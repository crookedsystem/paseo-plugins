import type { RpcInput } from "@getpaseo/plugin";
import { execCommand, type PluginHookContext } from "@getpaseo/plugin/server";
import type { BaseBranch, listBaseBranchesRpc } from "../shared/base-branches";
import { resolveSourceCheckout } from "./source-checkout";

const LOCAL_REF_PREFIX = "refs/heads/";
const REMOTE_REF_PREFIX = "refs/remotes/";

export async function listBaseBranches(
  { projectId }: RpcInput<typeof listBaseBranchesRpc>,
  paseo: PluginHookContext["paseo"],
) {
  const sourceCheckout = await resolveSourceCheckout({ projectId }, paseo);
  const { stdout } = await execCommand(
    "git",
    ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes"],
    { cwd: sourceCheckout },
  );
  const branches = stdout
    .split("\n")
    .map((refName) => toBaseBranch(refName.trim()))
    .filter((branch): branch is BaseBranch => branch !== null);
  return { branches };
}

// A remote's HEAD is an alias of one of its branches, so it is left out to avoid a duplicate entry.
function toBaseBranch(refName: string): BaseBranch | null {
  if (refName.startsWith(LOCAL_REF_PREFIX)) {
    return { name: refName.slice(LOCAL_REF_PREFIX.length), kind: "local" };
  }
  if (refName.startsWith(REMOTE_REF_PREFIX) && !refName.endsWith("/HEAD")) {
    return { name: refName.slice(REMOTE_REF_PREFIX.length), kind: "remote" };
  }
  return null;
}
