import type { DeviceCommand } from "./types";

export function mergeCommand(
  commands: DeviceCommand[],
  command: DeviceCommand,
  limit: number,
  replaceExisting: boolean
): DeviceCommand[] {
  const index = commands.findIndex((item) => String(item.id) === String(command.id));
  if (index < 0) return [command, ...commands].slice(0, limit);
  if (!replaceExisting) return commands;
  return commands.map((item, i) => (i === index ? command : item));
}
