import { validateAccountData } from "./validator.js";

export function groupLabel(group) {
  return group || "未分组";
}

export function defaultGroupForAccounts(accounts) {
  const counts = new Map();
  for (const account of accounts) {
    counts.set(account.group, (counts.get(account.group) || 0) + 1);
  }
  return [...counts].sort((left, right) => {
    const countDifference = right[1] - left[1];
    if (countDifference) return countDifference;
    if (!left[0]) return 1;
    if (!right[0]) return -1;
    return left[0].localeCompare(right[0], "zh-CN");
  })[0]?.[0] || "";
}

function accountIdentity(account) {
  return account.authType === "token" ? `token:${account.token}` : `password:${account.username}`;
}

function comparableAccount(account) {
  const comparable = {
    authType: account.authType,
    group: account.group,
    name: account.name
  };
  if (account.authType === "token") comparable.token = account.token;
  else {
    comparable.username = account.username;
    comparable.password = account.password;
  }
  return comparable;
}

function conflictFields(local, remote) {
  const fields = [];
  if (local.name !== remote.name) fields.push("name");
  if (local.group !== remote.group) fields.push("group");
  if (local.authType === "password" && local.password !== remote.password) fields.push("password");
  return fields;
}

function withLatestFillTime(account, local, remote) {
  const merged = structuredClone(account);
  const latest = Math.max(local.lastFilledAt || 0, remote.lastFilledAt || 0);
  if (latest) merged.lastFilledAt = latest;
  else delete merged.lastFilledAt;
  return merged;
}

export async function mergeAccountDataUnion(local, remote, resolveConflict) {
  validateAccountData(local);
  validateAccountData(remote);
  if (typeof resolveConflict !== "function") throw new Error("缺少同步冲突处理器");

  const result = { version: 1, sites: {} };
  const origins = new Set([...Object.keys(local.sites), ...Object.keys(remote.sites)]);
  for (const origin of origins) {
    const localSite = local.sites[origin];
    const remoteSite = remote.sites[origin];
    const localAccounts = new Map((localSite?.accounts || []).map((account) => [accountIdentity(account), account]));
    const remoteAccounts = new Map((remoteSite?.accounts || []).map((account) => [accountIdentity(account), account]));
    const accounts = [];

    for (const identity of new Set([...localAccounts.keys(), ...remoteAccounts.keys()])) {
      const localAccount = localAccounts.get(identity);
      const remoteAccount = remoteAccounts.get(identity);
      if (!localAccount || !remoteAccount) {
        accounts.push(structuredClone(localAccount || remoteAccount));
        continue;
      }
      if (JSON.stringify(comparableAccount(localAccount)) === JSON.stringify(comparableAccount(remoteAccount))) {
        accounts.push(withLatestFillTime(localAccount, localAccount, remoteAccount));
        continue;
      }
      const selected = await resolveConflict({
        origin,
        local: structuredClone(localAccount),
        remote: structuredClone(remoteAccount),
        fields: conflictFields(localAccount, remoteAccount)
      });
      if (selected !== "local" && selected !== "remote") throw new Error("同步已取消");
      accounts.push(withLatestFillTime(
        selected === "local" ? localAccount : remoteAccount,
        localAccount,
        remoteAccount
      ));
    }

    if (accounts.length) {
      result.sites[origin] = {
        name: localSite?.name || remoteSite?.name || "",
        url: localSite?.url || remoteSite?.url || "",
        accounts
      };
    }
  }
  validateAccountData(result);
  return result;
}
