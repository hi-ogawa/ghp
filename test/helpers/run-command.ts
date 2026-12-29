import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";

export type CommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

// shorter than the default test timeout, so a hang reports the command and its output
const TIMEOUT_MS = 4000;

export async function runCommand(
  command: string,
  args: string[],
  options: {
    env: NodeJS.ProcessEnv;
    /** Input to pipe to the command. A stream can delay it or never end it. */
    stdin?: string | Readable;
  },
): Promise<CommandResult> {
  const child = spawn(command, args, { env: options.env, stdio: ["pipe", "pipe", "pipe"] });
  const input = options.stdin ?? "";
  // a command may exit without reading its input, which breaks the pipe
  pipeline(typeof input === "string" ? Readable.from([input]) : input, child.stdin).catch(() => {});

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, TIMEOUT_MS);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      new Promise<number | null>((resolve, reject) => {
        child.on("error", reject);
        child.on("close", resolve);
      }),
    ]);
    if (timedOut) {
      throw new Error(
        `Killed after ${TIMEOUT_MS} ms: ${[command, ...args].join(" ")}\nstdout: ${stdout}\nstderr: ${stderr}`,
      );
    }
    return { stdout, stderr, exitCode };
  } finally {
    clearTimeout(timer);
  }
}
