import { FIXTURE_FAILURE_MODES, type FixtureFailureMode } from "../types.js";

export function parseFailureModes(raw: string | undefined | null): Set<FixtureFailureMode> {
  const set = new Set<FixtureFailureMode>();
  if (!raw) return set;
  for (const part of raw.split(/[,\s]+/)) {
    const mode = part.trim() as FixtureFailureMode;
    if ((FIXTURE_FAILURE_MODES as readonly string[]).includes(mode)) {
      set.add(mode);
    }
  }
  return set;
}

export function modesFromRequest(url: URL, envValue = process.env.FIXTURE_FAIL): Set<FixtureFailureMode> {
  const fromQuery = parseFailureModes(url.searchParams.get("fail"));
  if (fromQuery.size > 0) return fromQuery;
  return parseFailureModes(envValue);
}
