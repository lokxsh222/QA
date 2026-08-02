/** Parse GitHub / Bitbucket repo URLs for branch and optional subfolder. */
export type ParsedRepoUrl = {
  provider: "github" | "bitbucket" | null;
  baseUrl: string;
  /** Branch/revision from the URL, empty when not present. */
  branch: string;
  subpath: string;
};

export function parseRepoUrl(url?: string | null): ParsedRepoUrl {
  const trimmed = (url ?? "").trim();
  if (!trimmed) {
    return { provider: null, baseUrl: "", branch: "", subpath: "" };
  }

  const gh = trimmed.match(
    /^https?:\/\/github\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?(?:\/tree\/([^/?#]+)(?:\/(.*))?)?\/?$/i,
  );
  if (gh) {
    const owner = gh[1];
    const repo = gh[2].replace(/\.git$/i, "");
    const subpath = (gh[4] || "").replace(/^\/+|\/+$/g, "");
    return {
      provider: "github",
      baseUrl: `https://github.com/${owner}/${repo}`,
      branch: gh[3] || "",
      subpath,
    };
  }

  const bb = trimmed.match(
    /^https?:\/\/bitbucket\.org\/([^/]+)\/([^/?#]+?)(?:\.git)?(?:\/src\/([^/?#]+)(?:\/(.*))?)?\/?$/i,
  );
  if (bb) {
    const workspace = bb[1];
    const repo = bb[2].replace(/\.git$/i, "");
    const subpath = (bb[4] || "").replace(/^\/+|\/+$/g, "");
    return {
      provider: "bitbucket",
      baseUrl: `https://bitbucket.org/${workspace}/${repo}`,
      branch: bb[3] || "",
      subpath,
    };
  }

  return { provider: null, baseUrl: trimmed, branch: "", subpath: "" };
}

/** Branch from URL wins; otherwise use the UI field. */
export function resolveRepoBranch(repoUrl?: string | null, repoBranch?: string): string | undefined {
  const parsed = parseRepoUrl(repoUrl);
  if (parsed.branch) return parsed.branch;
  const fromField = repoBranch?.trim();
  return fromField || undefined;
}
