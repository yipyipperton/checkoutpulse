export function sampleReportHref(name: string): string;
export function listSampleRuns(samplesDir: string): Promise<string[]>;
export function renderSampleList(names: string[]): string;
export function resolveSiteFile(siteRoot: string, urlPath: string): Promise<string | undefined>;
export function collectSampleLinks(html: string): string[];
export function assertSampleLinksResolve(siteRoot: string, html: string): Promise<string[]>;
