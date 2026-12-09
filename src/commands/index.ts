import { Command } from "commander";
import { description, version } from "../../package.json";
import { createCfstCommand } from "./cfst";
import { createSkCommand } from "./sk";

export function createProgram(): Command {
  const program = new Command()
    .name("kksk")
    .description(description)
    .version(version);

  program.addCommand(createSkCommand());
  program.addCommand(createCfstCommand());

  return program;
}
