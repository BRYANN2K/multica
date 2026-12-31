import { isDesktopShell } from "../../platform/local-directory";

/**
 * Whether this app leaves out what cannot work: services announced but not
 * there, the invitation to set up an assistant, links to another project's help.
 */
export const nothingThatCannotWork = (): boolean => isDesktopShell();
