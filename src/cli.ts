#!/usr/bin/env node

import { createProgram } from "./commands";

async function main(): Promise<void> {
  const program = createProgram();

  if (process.argv.length === 2) {
    program.outputHelp();
    return;
  }

  await program.parseAsync(process.argv);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`kksk: ${message}\n`);
  process.exitCode = 1;
});
