import { createSocket } from "node:dgram";
import {
	type BrowserContext,
	expect,
	type Page,
	test,
	type WebSocketRoute,
} from "@playwright/test";

const endpoint = "https://peer-fixture.invalid";
const port = Number(process.env.PLAYWRIGHT_PORT ?? "4173") + 1;
const diagnostics = `http://127.0.0.1:${port}/nothing-personal/diagnostics/connectivity.html`;

declare global {
	interface Window {
		diagnosticTestConnections: RTCPeerConnection[];
		diagnosticTestIncoming: RTCDataChannel[];
		diagnosticTestIce: RTCConfiguration[];
		diagnosticReleaseDirectory?: () => void;
		diagnosticReadySent?: number;
		diagnosticReleaseStats?: () => void;
	}
}

// Minimal IPv4 STUN binding fixture for isolated browsers. Some WebKit
// environments withhold host candidates. Never relay traffic or log addresses.
const stun = createSocket("udp4");
test.beforeAll(async () => {
	stun.on("message", (request, remote) => {
		if (
			request.length < 20 ||
			request.readUInt16BE() !== 1 ||
			request.readUInt32BE(4) !== 0x2112a442 ||
			remote.address !== "127.0.0.1"
		)
			return;
		const reply = Buffer.alloc(32);
		reply.writeUInt16BE(0x0101);
		reply.writeUInt16BE(12, 2);
		request.copy(reply, 4, 4, 20);
		reply.writeUInt16BE(0x0020, 20); // XOR-MAPPED-ADDRESS
		reply.writeUInt16BE(8, 22);
		reply[25] = 1;
		reply.writeUInt16BE(remote.port ^ 0x2112, 26);
		reply.writeUInt32BE(0x7f000001 ^ 0x2112a442, 28);
		stun.send(reply, remote.port, remote.address);
	});
	await new Promise<void>((resolve, reject) => {
		stun.once("error", reject);
		stun.bind(0, "127.0.0.1", resolve);
	});
});
test.afterAll(() => {
	stun.close();
});

class SignalingFixture {
	#peers = new Map<string, WebSocketRoute>();
	offline = false;
	refusedConnections = 0;
	offers: string[] = [];
	offerCounts = new Map<string, number>();
	expiredOffers = new Map<string, number>();
	candidateLinks = new Set<string>();

	async install(context: BrowserContext): Promise<void> {
		await context.addInitScript((port: number) => {
			const NativePeerConnection = window.RTCPeerConnection;
			if (!NativePeerConnection) throw new Error("Native WebRTC unavailable");
			window.diagnosticTestConnections = [];
			window.diagnosticTestIncoming = [];
			window.diagnosticTestIce = [];
			window.RTCPeerConnection = class extends NativePeerConnection {
				constructor(config?: RTCConfiguration) {
					super({
						...config,
						iceServers: [{ urls: `stun:127.0.0.1:${port}` }],
						iceTransportPolicy: "all",
					});
					if (config) window.diagnosticTestIce.push(config);
					window.diagnosticTestConnections.push(this);
					this.addEventListener("datachannel", ({ channel }) => {
						window.diagnosticTestIncoming.push(channel);
					});
				}
			};
		}, stun.address().port);
		await context.routeWebSocket(
			/^wss:\/\/peer-fixture\.invalid\/peerjs\?/u,
			(socket) => {
				const id = new URL(socket.url()).searchParams.get("id");
				if (!id || this.offline) {
					this.refusedConnections++;
					void socket.close();
					return;
				}
				this.#peers.set(id, socket);
				socket.onClose(() => {
					if (this.#peers.get(id) === socket) this.#peers.delete(id);
				});
				socket.onMessage((frame) => {
					const packet = JSON.parse(frame.toString());
					if (packet.type === "HEARTBEAT") return;
					if (packet.type === "CANDIDATE")
						this.candidateLinks.add(packet.payload.connectionId);
					const target = this.#peers.get(packet.dst);
					if (packet.type === "OFFER") {
						const pair = `${id}:${packet.dst}`;
						this.offers.push(packet.payload.connectionId);
						this.offerCounts.set(pair, (this.offerCounts.get(pair) ?? 0) + 1);
						if (!target) {
							this.expiredOffers.set(
								pair,
								(this.expiredOffers.get(pair) ?? 0) + 1,
							);
							socket.send(JSON.stringify({ type: "EXPIRE", src: packet.dst }));
						}
					}
					if (!target) return;
					target.send(JSON.stringify({ ...packet, src: id }));
				});
				socket.send(JSON.stringify({ type: "OPEN" }));
			},
		);
	}

	async stop(): Promise<void> {
		this.offline = true;
		const sockets = [...this.#peers.values()];
		this.#peers.clear();
		await Promise.all(sockets.map((socket) => socket.close()));
	}
}

async function openDiagnostics(page: Page, url: string): Promise<void> {
	await page.goto(url);
	await page.getByLabel("PeerServer HTTPS endpoint").fill(endpoint);
}

async function cachedRouting(
	page: Page,
): Promise<{ id: string; guests: string[]; expiresAt: number } | undefined> {
	return page.evaluate(() => {
		const record = Object.entries(localStorage).find(([key]) =>
			key.startsWith("nothing-personal.diagnostics.room."),
		)?.[1];
		return record ? JSON.parse(record) : undefined;
	});
}

async function guestSeat(page: Page): Promise<string> {
	const seat = (await cachedRouting(page))?.id;
	if (!seat) throw new Error("Expected a stored diagnostic guest seat");
	return seat;
}

async function holdNextStats(page: Page): Promise<void> {
	await page.evaluate(() => {
		const getStats = RTCPeerConnection.prototype.getStats;
		delete window.diagnosticReleaseStats;
		RTCPeerConnection.prototype.getStats = async function (selector) {
			RTCPeerConnection.prototype.getStats = getStats;
			const stats = await getStats.call(this, selector);
			await new Promise<void>((resolve) => {
				window.diagnosticReleaseStats = () => {
					delete window.diagnosticReleaseStats;
					resolve();
				};
			});
			return stats;
		};
	});
}

test("exchanges ordered WebRTC updates across contexts, survives signaling loss and reconnects", {
	tag: "@webrtc",
}, async ({ browser }) => {
	const fixture = new SignalingFixture();

	const hostContext = await browser.newContext();
	const guestContext = await browser.newContext();
	const freshContext = await browser.newContext();
	const errors: string[] = [];
	try {
		await Promise.all(
			[hostContext, guestContext, freshContext].map((context) =>
				fixture.install(context),
			),
		);
		const [host, guest, fresh] = await Promise.all([
			hostContext.newPage(),
			guestContext.newPage(),
			freshContext.newPage(),
		]);
		for (const page of [host, guest, fresh])
			page.on("pageerror", (error) => errors.push(error.message));

		await openDiagnostics(host, diagnostics);
		await host
			.getByRole("button", { name: "Create diagnostic invite" })
			.click();
		const inviteInput = host.getByLabel("Private diagnostic invite");
		await expect(inviteInput).toBeVisible();
		const invite = await inviteInput.inputValue();
		await openDiagnostics(guest, invite);
		expect(new URL(guest.url()).hash).toBe("");
		await guest
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(guest.locator("#links")).toHaveText("1");
		await expect(host.locator("#links")).toHaveText("1");

		await guest.getByRole("button", { name: "Send next update" }).click();
		await expect(host.locator("#received")).toHaveText("1");
		await expect(guest.locator("#acked")).toHaveText("1");
		const initial = fixture.offers.at(-1);
		if (!initial) throw new Error("Expected an initial ICE offer");
		await expect.poll(() => fixture.candidateLinks.has(initial)).toBe(true);
		await expect(guest.locator("#latency")).toHaveText(/^\d+ ms$/u);
		await expect(host.locator("#latency")).toHaveText("—");

		await fixture.stop();
		await expect(host.locator("#signaling")).toHaveText("Offline");
		await expect(guest.locator("#signaling")).toHaveText("Offline");
		await guest.getByRole("button", { name: "Send next update" }).click();
		await expect(host.locator("#received")).toHaveText("2");
		await expect(guest.locator("#acked")).toHaveText("2");
		await host.getByRole("button", { name: "Send next update" }).click();
		await expect(guest.locator("#received")).toHaveText("1");
		await expect(host.locator("#acked")).toHaveText("1");

		await openDiagnostics(fresh, invite);
		await fresh
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(fresh.locator("#activity")).toHaveText(
			"PeerServer connection was lost",
		);

		await guest.getByRole("button", { name: "Close selected link" }).click();
		await expect(host.locator("#links")).toHaveText("0");
		await expect(guest.locator("#links")).toHaveText("0");
		const refusedBeforeReconnect = fixture.refusedConnections;
		await guest
			.getByRole("button", { name: "Reconnect selected link" })
			.click();
		await expect
			.poll(() => fixture.refusedConnections)
			.toBeGreaterThan(refusedBeforeReconnect);
		await expect(guest.locator("#links")).toHaveText("0");
		await expect(guest.locator("#signaling")).toHaveText("Offline");

		fixture.offline = false;
		await host.getByRole("button", { name: "Resume signaling" }).click();
		await expect(host.locator("#signaling")).toHaveText("Open");
		await expect(guest.locator("#links")).toHaveText("1");
		await expect(host.locator("#links")).toHaveText("1");
		await expect(guest.locator("#reconnect-time")).toHaveText(/^\d+ ms$/u);
		await expect(guest.locator("#latency")).toHaveText("—");
		const replacement = fixture.offers.at(-1);
		if (!replacement) throw new Error("Expected a replacement ICE offer");
		expect(replacement).not.toBe(initial);
		await expect.poll(() => fixture.candidateLinks.has(replacement)).toBe(true);

		await guest.getByRole("button", { name: "Send next update" }).click();
		await expect(host.locator("#received")).toHaveText("3");
		await expect(guest.locator("#acked")).toHaveText("3");
		await guest.getByRole("button", { name: "Measure route" }).click();
		await expect(guest.locator("#gathering")).toHaveText(/gathering|complete/u);
		await expect(guest.locator("#route")).toHaveText(/direct|unknown/u);

		await fresh
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(fresh.locator("#links")).toHaveText("2");
		await expect(host.locator("#links")).toHaveText("2");
		await expect(guest.locator("#links")).toHaveText("2");
		await fresh.getByRole("button", { name: "Send next update" }).click();
		await expect(fresh.locator("#acked")).toHaveText("1");
		expect(errors).toEqual([]);
	} catch (error) {
		console.log("RTC fixture counts", {
			offers: fixture.offers.length,
			candidateLinks: fixture.candidateLinks.size,
		});
		for (const ctx of [hostContext, guestContext]) {
			for (const page of ctx.pages()) {
				console.log(
					await page
						.evaluate(() => ({
							status: document.getElementById("activity")?.textContent,
							links: window.diagnosticTestConnections?.map((c) => [
								c.connectionState,
								c.iceConnectionState,
								c.iceGatheringState,
								c.signalingState,
							]),
						}))
						.catch(() => "page unavailable"),
				);
			}
		}
		throw error;
	} finally {
		await Promise.all(
			[hostContext, guestContext, freshContext].map((context) =>
				context.close(),
			),
		);
	}
});

test("grows the authenticated mesh to 15 links and exchanges updates after the creator leaves", {
	tag: "@webrtc",
}, async ({ browser }) => {
	const fixture = new SignalingFixture();
	const contexts: BrowserContext[] = [];
	try {
		async function seat(url: string): Promise<Page> {
			const context = await browser.newContext();
			contexts.push(context);
			await fixture.install(context);
			const page = await context.newPage();
			await openDiagnostics(page, url);
			return page;
		}

		const host = await seat(diagnostics);
		await host
			.getByRole("button", { name: "Create diagnostic invite" })
			.click();
		const inviteField = host.getByLabel("Private diagnostic invite");
		await expect(inviteField).toBeVisible();
		const invite = await inviteField.inputValue();
		const pages = [host];
		for (const count of [2, 4, 6]) {
			const guests = await Promise.all(
				Array.from({ length: count - pages.length }, () => seat(invite)),
			);
			await Promise.all(
				guests.map((page) =>
					page.getByRole("button", { name: "Join diagnostic session" }).click(),
				),
			);
			pages.push(...guests);
			await Promise.all(
				pages.map((page) =>
					expect(page.locator("#links")).toHaveText(String(count - 1)),
				),
			);
			expect(await cachedRouting(host)).toBeUndefined();
			for (const page of pages.slice(1)) {
				expect((await cachedRouting(page))?.guests).toHaveLength(count - 1);
			}
		}

		const first = pages[1];
		const second = pages[2];
		if (!first || !second) throw new Error("Expected two joined guests");
		const [firstSeat, secondSeat] = await Promise.all([
			guestSeat(first),
			guestSeat(second),
		]);
		const guests = await Promise.all(
			pages.slice(1).map(async (page) => ({ page, id: await guestSeat(page) })),
		);
		const largest = guests.reduce((a, b) => (a.id > b.id ? a : b));
		await host.close();
		await Promise.all(
			pages
				.slice(1)
				.map((page) => expect(page.locator("#links")).toHaveText("4")),
		);
		await first.getByLabel("Remote seat").selectOption(secondSeat);
		await second.getByLabel("Remote seat").selectOption(firstSeat);
		await first.getByRole("button", { name: "Send next update" }).click();
		await expect(second.locator("#received")).toHaveText("1");
		await expect(first.locator("#acked")).toHaveText("1");
		await expect(first.locator("#latency")).toHaveText(/^\d+ ms$/u);
		await first.getByLabel("Remote seat").selectOption({ label: "Creator" });
		await expect(first.locator("#latency")).toHaveText("—");
		await first.getByLabel("Remote seat").selectOption(secondSeat);
		await expect(first.locator("#latency")).toHaveText(/^\d+ ms$/u);

		await openDiagnostics(largest.page, invite);
		await largest.page
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(largest.page.locator("#links")).toHaveText("4", {
			timeout: 15_000,
		});
		expect(await guestSeat(largest.page)).toBe(largest.id);
		const other = guests.find((entry) => entry.id !== largest.id);
		if (!other) throw new Error("Expected a remaining guest");
		await largest.page.getByLabel("Remote seat").selectOption(other.id);
		await largest.page
			.getByRole("button", { name: "Send next update" })
			.click();
		await expect(largest.page.locator("#acked")).toHaveText("1");

		const newGuest = await seat(invite);
		const beforeNewGuest = fixture.offers.length;
		await newGuest
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(newGuest.locator("#activity")).toHaveText(
			"Remote peer is unavailable",
		);
		expect(fixture.offers).toHaveLength(beforeNewGuest + 1);
	} finally {
		await Promise.all(contexts.map((context) => context.close()));
	}
});

test("repairs a failed ICE link and redials until an absent guest returns", {
	tag: "@webrtc",
}, async ({ browser }) => {
	test.setTimeout(45_000);
	const fixture = new SignalingFixture();
	const contexts: BrowserContext[] = [];
	async function seat(url: string): Promise<Page> {
		const context = await browser.newContext();
		contexts.push(context);
		await fixture.install(context);
		const page = await context.newPage();
		await openDiagnostics(page, url);
		return page;
	}

	try {
		const host = await seat(diagnostics);
		await host
			.getByRole("button", { name: "Create diagnostic invite" })
			.click();
		const inviteField = host.getByLabel("Private diagnostic invite");
		await expect(inviteField).toBeVisible();
		const invite = await inviteField.inputValue();
		const guests = await Promise.all([seat(invite), seat(invite)]);
		for (const guest of guests) {
			await guest
				.getByRole("button", { name: "Join diagnostic session" })
				.click();
			await expect(
				guest.getByRole("button", { name: "Send next update" }),
			).toBeEnabled({ timeout: 12_000 });
		}
		await Promise.all(
			guests.map((page) =>
				expect(page.locator("#links")).toHaveText("2", { timeout: 12_000 }),
			),
		);
		await host.close();
		await Promise.all(
			guests.map((page) => expect(page.locator("#links")).toHaveText("1")),
		);

		const seats = await Promise.all(
			guests.map(async (page) => ({ page, id: await guestSeat(page) })),
		);
		const [smaller, larger] = seats.sort((a, b) => (a.id < b.id ? -1 : 1));
		if (!smaller || !larger) throw new Error("Expected two guest seats");
		const pair = `${smaller.id}:${larger.id}`;
		await smaller.page.getByLabel("Remote seat").selectOption(larger.id);
		await larger.page.getByLabel("Remote seat").selectOption(smaller.id);
		const initial = fixture.offers.at(-1);
		if (!initial) throw new Error("Expected the guest link's original offer");

		const linksAfterFailure = await smaller.page.evaluate(() => {
			const active = window.diagnosticTestConnections.filter(
				(connection) =>
					connection.iceConnectionState === "connected" ||
					connection.iceConnectionState === "completed",
			);
			const [connection] = active;
			if (!connection || active.length !== 1)
				throw new Error("Expected one active guest connection");
			Object.defineProperty(connection, "iceConnectionState", {
				value: "failed",
			});
			connection.dispatchEvent(new Event("iceconnectionstatechange"));
			return document.getElementById("links")?.textContent;
		});
		expect(linksAfterFailure).toBe("0");
		await expect(smaller.page.locator("#links")).toHaveText("1");
		await expect(larger.page.locator("#links")).toHaveText("1");
		const rebuilt = fixture.offers.at(-1);
		if (!rebuilt) throw new Error("Expected a fresh ICE offer after failure");
		expect(rebuilt).not.toBe(initial);
		await expect.poll(() => fixture.candidateLinks.has(rebuilt)).toBe(true);
		await smaller.page
			.getByRole("button", { name: "Send next update" })
			.click();
		await expect(smaller.page.locator("#acked")).toHaveText("1");

		const beforeClose = fixture.offerCounts.get(pair);
		await larger.page
			.getByRole("button", { name: "Close selected link" })
			.click();
		await expect(smaller.page.locator("#links")).toHaveText("0");
		await expect(larger.page.locator("#links")).toHaveText("0");
		await expect(
			larger.page.getByRole("button", { name: "Reconnect selected link" }),
		).toBeEnabled();
		await new Promise((resolve) => setTimeout(resolve, 500));
		expect(fixture.offerCounts.get(pair)).toBe(beforeClose);
		await larger.page
			.getByRole("button", { name: "Reconnect selected link" })
			.click();
		await smaller.page
			.getByRole("button", { name: "Reconnect selected link" })
			.click();
		await expect(smaller.page.locator("#links")).toHaveText("1");

		await larger.page.goto("about:blank");
		await expect(smaller.page.locator("#links")).toHaveText("0");
		await expect
			.poll(() => fixture.expiredOffers.get(pair) ?? 0, { timeout: 12_000 })
			.toBeGreaterThanOrEqual(5);
		const returningContext = larger.page.context();
		await larger.page.close();
		const returning = await returningContext.newPage();
		await openDiagnostics(returning, invite);
		await returning
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(returning.locator("#links")).toHaveText("1", {
			timeout: 8_000,
		});
		expect(await guestSeat(returning)).toBe(larger.id);
		await expect(smaller.page.locator("#links")).toHaveText("1");
		await returning.getByLabel("Remote seat").selectOption(smaller.id);
		await returning.getByRole("button", { name: "Send next update" }).click();
		await expect(returning.locator("#acked")).toHaveText("1");
	} finally {
		await Promise.all(contexts.map((context) => context.close()));
	}
});

test("waits for both directories and scopes measurements to their link", {
	tag: "@webrtc",
}, async ({ browser }) => {
	const fixture = new SignalingFixture();
	const contexts = await Promise.all([
		browser.newContext(),
		browser.newContext(),
		browser.newContext(),
	]);
	try {
		const [host, existing, newcomer] = await Promise.all(
			contexts.map(async (context) => {
				await fixture.install(context);
				return context.newPage();
			}),
		);
		if (!host || !existing || !newcomer)
			throw new Error("Expected three diagnostic pages");
		await openDiagnostics(host, diagnostics);
		await host
			.getByRole("button", { name: "Create diagnostic invite" })
			.click();
		const inviteField = host.getByLabel("Private diagnostic invite");
		await expect(inviteField).toBeVisible();
		const invite = await inviteField.inputValue();
		const hostId = new URL(invite).hash.slice(1).split(".")[0];
		if (!hostId) throw new Error("Expected a diagnostic room ID");
		const existingId = "guest-ffffffff-ffff-4fff-8fff-ffffffffffff";
		const newcomerId = "guest-00000000-0000-4000-8000-000000000001";
		for (const [page, id] of [
			[existing, existingId],
			[newcomer, newcomerId],
		] as const) {
			await openDiagnostics(page, invite);
			await page.evaluate(
				({ hostId, id }) => {
					localStorage.setItem(
						`nothing-personal.diagnostics.room.${hostId}`,
						JSON.stringify({
							id,
							guests: [],
							expiresAt: Date.now() + 60_000,
						}),
					);
				},
				{ hostId, id },
			);
		}
		await existing
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(existing.locator("#links")).toHaveText("1");

		await host.evaluate(() => {
			const channel = window.diagnosticTestIncoming.find(
				(channel) => channel.readyState === "open",
			);
			if (!channel)
				throw new Error("Expected the creator's existing guest channel");
			const send = channel.send;
			let held = false;
			channel.send = function (frame) {
				if (!held && ArrayBuffer.isView(frame)) {
					const message = JSON.parse(new TextDecoder().decode(frame));
					if (message.kind === "directory" && message.guests.length === 2) {
						held = true;
						window.diagnosticReleaseDirectory = () =>
							Reflect.apply(send, this, [frame]);
						return;
					}
				}
				Reflect.apply(send, this, [frame]);
			};
		});
		await newcomer.evaluate(() => {
			const send = RTCDataChannel.prototype.send;
			window.diagnosticReadySent = 0;
			RTCDataChannel.prototype.send = function (frame) {
				if (
					ArrayBuffer.isView(frame) &&
					JSON.parse(new TextDecoder().decode(frame)).kind === "ready"
				) {
					window.diagnosticReadySent = (window.diagnosticReadySent ?? 0) + 1;
				}
				Reflect.apply(send, this, [frame]);
			};
		});
		const newcomerSeat = newcomer.getByLabel("Remote seat");
		const sendUpdate = newcomer.getByRole("button", {
			name: "Send next update",
		});
		const measure = newcomer.getByRole("button", { name: "Measure route" });
		await newcomer
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect
			.poll(async () =>
				Promise.all([
					newcomer.evaluate(() => window.diagnosticReadySent),
					newcomer.locator("#activity").textContent(),
					host.evaluate(() => Boolean(window.diagnosticReleaseDirectory)),
				]),
			)
			.toEqual([2, "Diagnostic channel opened", true]);
		await expect(newcomer.locator("#links")).toHaveText("1");
		await newcomerSeat.selectOption(existingId);
		await expect(sendUpdate).toBeDisabled();
		await expect(existing.locator("#links")).toHaveText("1");
		await host.evaluate(() => window.diagnosticReleaseDirectory?.());
		await expect(sendUpdate).toBeEnabled();
		await expect(existing.locator("#links")).toHaveText("2");
		await sendUpdate.click();
		await expect(newcomer.locator("#acked")).toHaveText("1");

		await holdNextStats(newcomer);
		await measure.click();
		await expect
			.poll(() =>
				newcomer.evaluate(() => Boolean(window.diagnosticReleaseStats)),
			)
			.toBe(true);
		await newcomerSeat.selectOption({ label: "Creator" });
		await newcomer.evaluate(() => window.diagnosticReleaseStats?.());
		await expect(newcomer.locator("#gathering")).toHaveText("—");
		await newcomerSeat.selectOption(existingId);
		await expect(newcomer.locator("#gathering")).toHaveText(
			/gathering|complete/u,
		);

		await holdNextStats(newcomer);
		await measure.click();
		await expect
			.poll(() =>
				newcomer.evaluate(() => Boolean(window.diagnosticReleaseStats)),
			)
			.toBe(true);
		await newcomer.getByRole("button", { name: "Close selected link" }).click();
		await expect(newcomer.locator("#links")).toHaveText("1");
		await newcomer
			.getByRole("button", { name: "Reconnect selected link" })
			.click();
		await expect(newcomer.locator("#links")).toHaveText("2");
		await newcomer.evaluate(() => window.diagnosticReleaseStats?.());
		await expect(newcomer.locator("#gathering")).toHaveText("—");
		await expect(newcomer.locator("#route")).toHaveText("—");
	} finally {
		await Promise.all(contexts.map((context) => context.close()));
	}
});

test("passes synthetic relay-only ICE settings without saving credentials", {
	tag: "@webrtc",
}, async ({ browser }) => {
	const fixture = new SignalingFixture();
	const hostContext = await browser.newContext();
	const guestContext = await browser.newContext();
	try {
		await Promise.all([
			fixture.install(hostContext),
			fixture.install(guestContext),
		]);
		const [host, guest] = await Promise.all([
			hostContext.newPage(),
			guestContext.newPage(),
		]);
		const urls = "turns:turn-fixture.invalid:5349?transport=tcp";
		const username = "fixture-user";
		const credential = "synthetic-turn-credential";
		await openDiagnostics(host, diagnostics);
		await host
			.getByRole("button", { name: "Create diagnostic invite" })
			.click();
		const field = host.getByLabel("Private diagnostic invite");
		await expect(field).toBeVisible();
		const invite = await field.inputValue();
		await openDiagnostics(guest, invite);
		const hostId = new URL(invite).hash.slice(1).split(".")[0];
		const expiredId = "guest-dddddddd-dddd-4ddd-8ddd-dddddddddddd";
		await guest.evaluate(
			({ hostId, expiredId }) => {
				localStorage.setItem(
					`nothing-personal.diagnostics.room.${hostId}`,
					JSON.stringify({
						id: expiredId,
						guests: [expiredId],
						expiresAt: Date.now(),
					}),
				);
			},
			{ hostId, expiredId },
		);
		await guest.getByLabel("Relay-only ICE").check();
		await guest.getByLabel("TURN URL", { exact: true }).fill(urls);
		await guest.getByLabel("Temporary TURN username").fill(username);
		await guest.getByLabel("Temporary TURN credential").fill(credential);
		await guest
			.getByRole("button", { name: "Join diagnostic session" })
			.click();
		await expect(guest.locator("#links")).toHaveText("1");
		const result = await guest.evaluate(() => ({
			ice: window.diagnosticTestIce,
			storage: JSON.stringify([localStorage, sessionStorage]),
		}));
		expect(result.ice).toContainEqual({
			iceTransportPolicy: "relay",
			iceServers: [{ urls, username, credential }],
		});
		for (const value of [
			urls,
			username,
			credential,
			new URL(invite).hash.slice(1).split(".")[1],
		]) {
			if (!value) throw new Error("Expected synthetic diagnostic input");
			expect(result.storage).not.toContain(value);
		}
		const cache = await cachedRouting(guest);
		expect(cache?.id).not.toBe(expiredId);
		expect(Object.keys(cache ?? {}).sort()).toEqual([
			"expiresAt",
			"guests",
			"id",
		]);
		expect(cache?.expiresAt).toBeGreaterThan(Date.now());
		expect(cache?.expiresAt).toBeLessThanOrEqual(
			Date.now() + 72 * 60 * 60 * 1000,
		);
		await expect(guest.getByLabel("Temporary TURN credential")).toHaveValue("");
	} finally {
		await Promise.all([hostContext.close(), guestContext.close()]);
	}
});

test("keeps diagnostics outside the production build", async ({ page }) => {
	await page.goto("./diagnostics/connectivity.html");
	await expect(
		page.getByRole("heading", { name: "Connectivity diagnostics" }),
	).toHaveCount(0);
});
