// Intentionally reuse the CFST names with a different signature.
export interface CfstOptions {
  label: string;
}

export function resolveCfstOptions(options: CfstOptions): string {
  return options.label;
}
