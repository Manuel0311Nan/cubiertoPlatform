import { z } from "zod";

/**
 * RES-11: reglas de reserva del local (`ReservationSettings`). Si el local no las ha tocado, valen
 * los valores por defecto de la spec.
 */

export interface DurationRule {
  upTo: number;
  minutes: number;
}

export interface ReservationRules {
  autoConfirm: boolean;
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
  maxOnlinePartySize: number;
  durationByPartySize: DurationRule[];
  cancellationCutoffMinutes: number;
  policyText: string | null;
}

export const DEFAULT_DURATIONS: DurationRule[] = [
  { upTo: 2, minutes: 90 },
  { upTo: 6, minutes: 120 },
  { upTo: 99, minutes: 150 },
];

export const DEFAULT_RULES: ReservationRules = {
  autoConfirm: true,
  minAdvanceMinutes: 60,
  maxAdvanceDays: 60,
  maxOnlinePartySize: 8,
  durationByPartySize: DEFAULT_DURATIONS,
  cancellationCutoffMinutes: 120,
  policyText: null,
};

/** Tamaño máximo de grupo que se puede apuntar (también por teléfono). */
export const MAX_PARTY_SIZE = 99;

const durationRuleSchema = z.object({ upTo: z.number().int().min(1).max(MAX_PARTY_SIZE), minutes: z.number().int().min(15).max(480) });

/** Lee lo guardado; lo que no tenga la forma esperada cae a los valores por defecto. */
export function readDurations(value: unknown): DurationRule[] {
  const parsed = z.array(durationRuleSchema).min(1).safeParse(value);
  if (!parsed.success) return DEFAULT_DURATIONS;
  return [...parsed.data].sort((a, b) => a.upTo - b.upTo);
}

/** Duración de una reserva según el tamaño del grupo: la primera regla que lo cubre; si ninguna, la última. */
export function durationFor(partySize: number, rules: readonly DurationRule[]): number {
  const sorted = [...rules].sort((a, b) => a.upTo - b.upTo);
  return (sorted.find((r) => partySize <= r.upTo) ?? sorted.at(-1) ?? DEFAULT_DURATIONS.at(-1)!).minutes;
}

const intField = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/**
 * Formulario de reglas (RES-11). Duraciones en tres tramos: "hasta 2", "hasta 6" y "más".
 * Las horas de antelación mínima se piden en horas y se guardan en minutos.
 */
export const rulesFormSchema = z
  .object({
    autoConfirm: z.enum(["on", "off"]).transform((v) => v === "on"),
    minAdvanceHours: z.coerce.number().min(0).max(72),
    maxAdvanceDays: intField(1, 365),
    maxOnlinePartySize: intField(1, 30),
    smallUpTo: intField(1, 20),
    smallMinutes: intField(30, 360),
    mediumUpTo: intField(2, 40),
    mediumMinutes: intField(30, 360),
    largeMinutes: intField(30, 480),
    cancellationCutoffHours: z.coerce.number().min(0).max(72),
    policyText: z
      .string()
      .trim()
      .max(200)
      .transform((v) => (v === "" ? null : v)),
  })
  .refine((v) => v.mediumUpTo > v.smallUpTo, { path: ["mediumUpTo"], message: "MEDIUM_BELOW_SMALL" });

export type RulesFormField = keyof z.input<typeof rulesFormSchema>;

export function rulesFromForm(input: z.output<typeof rulesFormSchema>): ReservationRules {
  return {
    autoConfirm: input.autoConfirm,
    minAdvanceMinutes: Math.round(input.minAdvanceHours * 60),
    maxAdvanceDays: input.maxAdvanceDays,
    maxOnlinePartySize: input.maxOnlinePartySize,
    durationByPartySize: [
      { upTo: input.smallUpTo, minutes: input.smallMinutes },
      { upTo: input.mediumUpTo, minutes: input.mediumMinutes },
      { upTo: MAX_PARTY_SIZE, minutes: input.largeMinutes },
    ],
    cancellationCutoffMinutes: Math.round(input.cancellationCutoffHours * 60),
    policyText: input.policyText,
  };
}
