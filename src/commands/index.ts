import { Command } from "commander";
import { description, version } from "../../package.json";
import { createSkCommand } from "./sk";

export function createProgram(): Command {
  const program = new Command()
    .name("kksk")
    .description(description)
    .version(version)
    .configureHelp({ sortSubcommands: true });

  program.addCommand(createSkCommand());

  return program;
}
