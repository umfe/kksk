import { randomInt } from "node:crypto";

// Cloudflare's published IPv4 ranges: https://www.cloudflare.com/ips-v4
export const CLOUDFLARE_IPV4_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
] as const;

export function generateCandidates(): string[] {
  const candidates: string[] = [];

  for (const range of CLOUDFLARE_IPV4_RANGES) {
    const [network, prefix] = range.split("/");
    const octets = network.split(".").map(Number);
    const firstSubnet = octets[0] * 65536 + octets[1] * 256 + octets[2];
    const subnetCount = 2 ** (24 - Number(prefix));

    for (let offset = 0; offset < subnetCount; offset++) {
      const subnet = firstSubnet + offset;
      const first = Math.floor(subnet / 65536);
      const second = Math.floor(subnet / 256) % 256;
      const third = subnet % 256;
      candidates.push(`${first}.${second}.${third}.${randomInt(256)}`);
    }
  }

  return candidates;
}
