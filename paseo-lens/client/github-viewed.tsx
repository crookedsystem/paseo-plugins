import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import type { GitHubViewedChange, GitHubViewedSnapshot } from "../shared/github-viewed";

const VIEWED_REFRESH_MS = 15000;

interface GitHubViewedOptions {
  enabled: boolean;
  scopedKey: string;
  headSha: string;
  read(): Promise<GitHubViewedSnapshot>;
  write(input: GitHubViewedChange): Promise<GitHubViewedSnapshot>;
}

export function useGitHubViewed({ enabled, scopedKey, headSha, read, write }: GitHubViewedOptions) {
  const cache = useQueryClient();
  const key = ["paseo-lens-github-viewed", scopedKey, headSha] as const;
  const writing = useRef(false);
  const remote = useQuery({
    queryKey: key,
    queryFn: read,
    enabled,
    retry: false,
    networkMode: "always",
    refetchInterval: () => writing.current ? false : VIEWED_REFRESH_MS,
    refetchOnWindowFocus: "always",
  });
  const update = useMutation({
    mutationFn: async ({ input, send }: { input: GitHubViewedChange; scope: typeof key; send: GitHubViewedOptions["write"] }) => {
      const result = await send(input);
      if (result.headSha !== input.headSha || result.accountId !== input.accountId) {
        throw new Error("GitHub returned Viewed state for a different account or revision.");
      }
      return result;
    },
    onMutate: async ({ scope }) => {
      await cache.cancelQueries({ queryKey: scope, exact: true });
    },
    onSuccess: (result, { scope }) => { cache.setQueryData(scope, result); },
    retry: false,
    networkMode: "always",
  });

  const snapshot = enabled && remote.data?.headSha === headSha ? remote.data : undefined;
  const files = new Map(snapshot?.files.map((file) => [file.path, file.state]));
  const sameScope = update.variables?.scope[1] === scopedKey && update.variables?.scope[2] === headSha;
  const pending = update.isPending;
  const pendingPath = sameScope && pending ? update.variables?.input.path : undefined;

  async function toggle(path: string, viewed: boolean): Promise<boolean> {
    if (!snapshot || remote.isError || writing.current || !files.has(path)) return false;
    writing.current = true;
    try {
      await update.mutateAsync({ input: { accountId: snapshot.accountId, headSha, path, viewed }, scope: key, send: write });
      return true;
    } catch {
      return false;
    } finally {
      writing.current = false;
    }
  }

  return {
    account: snapshot?.account,
    accountId: snapshot?.accountId,
    files,
    pending,
    pendingPath,
    isFetching: enabled && remote.isFetching,
    error: enabled ? (sameScope && update.isError ? update.error : remote.error) : null,
    refresh: async () => { if (enabled && !writing.current) await remote.refetch(); },
    toggle,
  };
}
