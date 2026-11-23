import { Command } from "commander";

export function createSkCommand(): Command {
  return new Command("sk")
    .description("Print sk.")
    .action(() => {
      process.stdout.write("sk\n");
    });
}
