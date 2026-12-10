export interface PackageRanges {
  ranges: Record<string, string>;
  peers: Record<string, string>;
}

export interface RegistryLookup {
  versions(name: string): Promise<string[] | null>;
  dependencies(name: string, version: string): Promise<PackageRanges | null>;
}
