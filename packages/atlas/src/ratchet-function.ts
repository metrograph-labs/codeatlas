/** The functions that the ratchet compares, and the dimensions of its limits. */

/** The dimensions of the ratchet. Each one passed its precision check in `DIMENSIONS`. */
export const RATCHET_DIMENSIONS = ["cognitive", "cyclomatic", "depth"] as const;
export type RatchetDimension = (typeof RATCHET_DIMENSIONS)[number];

/** One number for each dimension of the ratchet. */
export type RatchetValues = Readonly<Record<RatchetDimension, number>>;

/** One function that the ratchet compares. */
export interface RatchetFunction {
  readonly path: string;
  readonly name: string;
  readonly line: number;
  readonly values: RatchetValues;
  /** The hash of the code with no names, to find a function that moved and got a new name. */
  readonly hash: string;
}

/** This function gives the place of a function: `<path>#<qualified name>`. */
export const placeOf = (fn: { readonly path: string; readonly name: string }): string => `${fn.path}#${fn.name}`;
