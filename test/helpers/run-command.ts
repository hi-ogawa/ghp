import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";

export type CommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

export async function runCommand(
  command: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv },
): Promise<CommandResult> {
  const child = spawn(command, args, { env: options.env, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr, exitCode] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    }),
  ]);
  return { stdout, stderr, exitCode };
}
