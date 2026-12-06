import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { type BaseBranch, listBaseBranchesRpc } from "../shared/base-branches";

type BaseBranchesState =
  | { status: "loading" }
  | { status: "ready"; branches: readonly BaseBranch[] }
  | { status: "failed"; error: string };

// Loads the project's local and remote branches once per project.
export function useBaseBranches(projectId: string): BaseBranchesState {
  const listBaseBranches = useRpc(listBaseBranchesRpc);
  // Read through a ref so a new function identity from useRpc does not reload the list.
  const latestListBaseBranches = useRef(listBaseBranches);
  latestListBaseBranches.current = listBaseBranches;
  const [state, setState] = useState<BaseBranchesState>({ status: "loading" });

  useEffect(() => {
    let isCancelled = false;
    setState({ status: "loading" });
    latestListBaseBranches
      .current({ projectId })
      .then(({ branches }) => {
        if (!isCancelled) setState({ status: "ready", branches });
      })
      .catch((error: unknown) => {
        if (!isCancelled) setState({ status: "failed", error: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      isCancelled = true;
    };
  }, [projectId]);

  return state;
}
