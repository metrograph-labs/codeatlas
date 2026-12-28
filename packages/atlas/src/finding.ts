/** The shape of a finding of a repository. Each kind of finding gives this shape, and `issues.ts` plans the issues of it. */

/** One place of a function in the files of a repository. */
export interface FindingSpot {
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
}

/** One finding of a repository. */
export interface Finding {
  /** The kind and the subject, with no line and no value, so an edit does not change it: `complex-function:<path>#<name>`. */
  readonly key: string;
  readonly kind: string;
  readonly title: string;
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
  readonly value: number;
  readonly limit: number;
  /** Each place of a finding with more than one place, the place of the finding first. */
  readonly places?: readonly FindingSpot[] | undefined;
}
