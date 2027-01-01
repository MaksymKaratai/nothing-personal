import { z } from "zod";

export const versions = Object.freeze({
	protocol: 1,
	rules: "0.3",
	content: "0.3",
	save: 1,
} as const);

const tileCount = 30;
const stageCount = 3;
const minPlayers = 2;
const maxPlayers = 6;

const credits = z.int().nonnegative();
const name = z.string().min(1);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const permitId = z.string().regex(/^P[0-9]{2}$/);
const districtId = z.string().regex(/^[a-z]+$/);
const tileIndex = z
	.int()
	.min(0)
	.max(tileCount - 1);
const deck = z.enum(["city", "market"]);
const tileType = z.enum([
	"hub",
	"business",
	"event",
	"transit",
	"fee",
	"inspection",
	"service",
	"rest",
]);
const purchaseSeconds = z.int().min(1).max(3600);
const roundLimit = z.int().positive().nullable();

export const settingsSchema = z
	.strictObject({
		purchaseSeconds,
		roundLimit,
		playerCap: z.int().min(minPlayers).max(maxPlayers),
	})
	.readonly();
export type Settings = z.infer<typeof settingsSchema>;

const tileFields = { index: tileIndex, name };
const permitTileFields = { ...tileFields, permit: permitId };
export const tileSchema = z.discriminatedUnion("type", [
	z.strictObject({ ...tileFields, type: z.literal("hub") }),
	z.strictObject({ ...permitTileFields, type: z.literal("business"), color }),
	z.strictObject({ ...tileFields, type: z.literal("event"), deck }),
	z.strictObject({ ...permitTileFields, type: z.literal("transit") }),
	z.strictObject({ ...tileFields, type: z.literal("fee"), amount: credits }),
	z.strictObject({ ...tileFields, type: z.literal("inspection") }),
	z.strictObject({ ...permitTileFields, type: z.literal("service") }),
	z.strictObject({ ...tileFields, type: z.literal("rest") }),
]);
export type Tile = z.infer<typeof tileSchema>;

const permitFields = {
	id: permitId,
	tile: tileIndex,
	name,
	price: credits,
	creditValue: credits,
};
export const permitSchema = z.discriminatedUnion("kind", [
	z.strictObject({
		...permitFields,
		kind: z.literal("business"),
		district: districtId,
		baseRent: credits,
		upgradeCost: credits,
		stageRent: z.tuple([credits, credits, credits, credits]),
	}),
	z.strictObject({ ...permitFields, kind: z.literal("transit") }),
	z.strictObject({ ...permitFields, kind: z.literal("service") }),
]);
export type Permit = z.infer<typeof permitSchema>;

export const effectSchema = z.discriminatedUnion("op", [
	z.strictObject({ op: z.literal("receive"), amount: credits }),
	z.strictObject({ op: z.literal("pay_bank"), amount: credits }),
	z.strictObject({
		op: z.literal("receive_per_active_business"),
		amount: credits,
	}),
	z.strictObject({
		op: z.literal("receive_per_active_transit"),
		amount: credits,
	}),
	z.strictObject({ op: z.literal("pay_per_stage"), amount: credits }),
	z.strictObject({
		op: z.literal("service_rebate"),
		with: credits,
		without: credits,
	}),
	z.strictObject({
		op: z.literal("business_support"),
		threshold: z.int().positive(),
		below: credits,
		otherwise: credits,
	}),
	z.strictObject({
		op: z.literal("move_relative"),
		steps: z
			.int()
			.min(1 - tileCount)
			.max(tileCount - 1)
			.refine((steps) => steps !== 0),
	}),
	z.strictObject({ op: z.literal("move_next_type"), type: tileType }),
	z.strictObject({
		op: z.literal("move_direct"),
		index: tileIndex,
		awardHub: z.boolean(),
	}),
	z.strictObject({ op: z.literal("advance_hub"), award: credits }),
]);
export type Effect = z.infer<typeof effectSchema>;

const cardSchema = z.strictObject({
	id: z.string().regex(/^(CITY|MARKET)-[0-9]{2}$/),
	deck,
	title: name,
	text: name,
	effect: effectSchema,
});

const districtSchema = z.strictObject({
	id: districtId,
	name,
	color,
	tiles: z.array(tileIndex).min(2).max(3),
});

export type Ratio = { numerator: number; denominator: number };

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
	while (right !== 0n) {
		[left, right] = [right, left % right];
	}
	return left;
}

const ratio = z
	.number()
	.nonnegative()
	.transform((value, context): Ratio => {
		// Convert the decimal spelling directly so fractions such as 1.2 stay exact.
		const [mantissa = "", exponent = "0"] = value.toString().split("e");
		const [whole = "", fraction = ""] = mantissa.split(".");
		const scale = fraction.length - Number(exponent);
		const numerator =
			BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -scale));
		const denominator = 10n ** BigInt(Math.max(0, scale));
		const divisor = greatestCommonDivisor(numerator, denominator);
		const reduced = {
			numerator: Number(numerator / divisor),
			denominator: Number(denominator / divisor),
		};
		if (
			!Number.isSafeInteger(reduced.numerator) ||
			!Number.isSafeInteger(reduced.denominator)
		) {
			context.addIssue({
				code: "custom",
				message: "Multiplier must reduce to a ratio of safe integers",
			});
			return z.NEVER;
		}
		return reduced;
	});

const configSchema = z.strictObject({
	title: name,
	version: z.literal(versions.content),
	currency: name,
	minPlayers: z.literal(minPlayers),
	maxPlayers: z.literal(maxPlayers),
	startingCash: credits,
	hubAward: credits,
	roundLimit,
	auctionStart: credits,
	auctionIncrement: z.int().positive(),
	auctionSeconds: z.literal(20),
	creditRepayMultiplier: ratio,
	upgradeMax: z.literal(stageCount),
	upgradeResaleFraction: ratio,
	transitRent: z.tuple([credits, credits, credits]),
	serviceRentMultiplier: z.tuple([ratio, ratio]),
	districtRentMultiplier: ratio,
	inspectionFee: credits,
	stageNames: z.tuple([name, name, name, name]),
	tiles: z.literal(tileCount),
	tagline: name,
	mapId: z.literal("metro-market"),
	mapName: name,
	movement: z.strictObject({ count: z.literal(1), sides: z.literal(20) }),
	purchaseSeconds,
	hostGraceSeconds: z.literal(120),
	activeSeatGraceSeconds: z.literal(180),
	retentionHours: z.literal(72),
});

export const contentSchema = z.strictObject({
	board: z.array(tileSchema).length(tileCount),
	config: configSchema,
	districts: z.array(districtSchema).length(6),
	events: z.array(cardSchema).length(20),
	permits: z.array(permitSchema).length(22),
});
export type ParsedContent = z.infer<typeof contentSchema>;
