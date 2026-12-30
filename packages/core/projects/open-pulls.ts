// The files of the open pull requests of a repository, read where its code is.

/** Lock files, builds and snapshots: nobody reads them line by line, and sharing one says nothing. */
const GENERATED =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|dist|vendor|__snapshots__)(\/|$)|\.(min\.(js|css)|snap|map)$/;

export const isGenerated = (path: string): boolean => GENERATED.test(path);

export interface OpenPullFiles {
  number: number;
  /** What it changes, without the generated files. */
  files: string[];
  /** Other open pull requests whose commits it holds. */
  builtOn: number[];
}
