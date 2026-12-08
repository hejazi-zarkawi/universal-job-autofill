import { embeddedApplicationProvider } from "../adapters/registry.mjs";
import { applicationChannel, eligibleUrl, permissionPattern } from "./application.mjs";

const pageScript = "autofill/page.bundle.js";
const staleFrameMessage = "The application frame changed. Detect fields again before filling.";
const loaderDelay = 180;

export class RoutingError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.code = code;
  }
}

export function staleFrame(cause) {
  return new RoutingError("stale-frame", staleFrameMessage, cause);
}

function transportError(error, stage) {
  const reason = String(error?.message ?? error);
  if (/no (?:frame|document) with id|frame .*removed|invalid (?:frame|document) id/i.test(reason)) return staleFrame(error);
  if (/no tab with id|tab (?:was )?closed/i.test(reason)) {
    return new RoutingError("missing-tab", "The application tab closed. Open the extension on the application tab.", error);
  }
  if (/permission|cannot access (?:contents|a|the)|cannot inject|restricted url/i.test(reason)) {
    return new RoutingError("site-permission", "The browser has not granted access to this application frame.", error);
  }
  if (/receiving end does not exist|could not establish connection/i.test(reason)) {
    return new RoutingError("missing-content-script", "The form is open, but the autofill script is missing. Detect fields to reconnect.", error);
  }
  if (/message (?:port|channel) closed|disconnected|back.forward cache/i.test(reason)) {
    return new RoutingError("disconnected-receiver", "The form disconnected before replying. Detect fields again and check for any values already filled.", error);
  }
  return new RoutingError(stage === "inject" ? "injection-failed" : "message-failed",
    stage === "inject" ? "The browser could not start the autofill script in this frame." :
      "The application frame could not handle the autofill request. Detect fields again.", error);
}

export async function sendToFrame(tabId, target, type, payload = {}, channel = applicationChannel) {
  const options = { frameId: target?.frameId ?? 0 };
  if (target?.documentId) options.documentId = target.documentId;
  let reply;
  try {
    reply = await chrome.tabs.sendMessage(tabId, { channel, type, ...payload }, options);
  } catch (error) {
    throw transportError(error, "message");
  }
  // Chromium also resolves to undefined when a listener exists but ignores this channel.
  if (reply == null) {
    if (type === "status") return { phase: "idle" };
    throw new RoutingError("disconnected-receiver",
      "The autofill script did not respond. Detect fields again and check for any values already filled.");
  }
  if (reply.errorCode) throw new RoutingError(reply.errorCode, reply.message);
  return reply;
}

async function inject(tabId, frame) {
  const target = { tabId };
  if (frame.documentId) target.documentIds = [frame.documentId];
  else if (frame.frameId !== 0) target.frameIds = [frame.frameId];
  try {
    const [injected] = await chrome.scripting.executeScript({ target, files: [pageScript] }) ?? [];
    if (!injected) throw new RoutingError("missing-content-script", "The browser did not install the autofill script in this frame. Detect fields to reconnect.");
    if (injected.frameId !== frame.frameId) throw staleFrame();
    if (injected?.documentId && frame.documentId && injected.documentId !== frame.documentId) throw staleFrame();
    return { ...frame, ...(injected?.documentId ? { documentId: injected.documentId } : {}) };
  } catch (error) {
    if (error instanceof RoutingError) throw error;
    throw transportError(error, "inject");
  }
}

function frameAddress(frame, byId) {
  let current = frame;
  for (let depth = 0; current && depth < 12; depth++) {
    const address = eligibleUrl(current.url);
    if (address) return address;
    if (!/^about:(?:blank|srcdoc)$/.test(current.url)) return null;
    current = byId.get(current.parentFrameId);
  }
  return null;
}

async function availableFrames(tab) {
  const listed = await chrome.webNavigation?.getAllFrames({ tabId: tab.id });
  const root = listed?.find(({ frameId }) => frameId === 0) ?? { frameId: 0, url: tab.url };
  if (root.url !== tab.url) throw staleFrame();
  const currentOrigin = new URL(tab.url).origin;
  const frames = listed?.length ? listed : [root];
  const byId = new Map(frames.map((frame) => [frame.frameId, frame]));
  const pending = new Map();
  const allowed = await Promise.all(frames.map(async (frame) => {
    const address = frameAddress(frame, byId);
    if (!address || frame.errorOccurred) return null;
    const frameUrl = { frameId: frame.frameId, documentId: frame.documentId, url: frame.url, origin: address.origin };
    if (address.origin === currentOrigin) return frameUrl;
    const pattern = permissionPattern(address.href);
    if (await chrome.permissions.contains({ origins: [pattern] })) return frameUrl;
    const provider = embeddedApplicationProvider(address);
    if (provider) pending.set(pattern, { hostname: address.hostname, pattern, ats: provider });
    return null;
  }));
  return { allowed: allowed.filter(Boolean), embeddedAccess: [...pending.values()] };
}

function priority(scan) {
  if (!scan.report.formKey) return -1;
  return scan.report.ats?.id === "generic" || scan.report.ats?.embeddedOnly ? 0 : 1;
}

export async function locateApplication(tab, { waitMs = 1500, origin, source } = {}) {
  const start = Date.now();
  let end = start + waitMs;
  const injected = new Map();
  let last;
  do {
    const { allowed: accessible, embeddedAccess } = await availableFrames(tab);
    const allowed = accessible.filter((frame) => (!origin || frame.origin === origin) &&
      (!source || (frame.frameId === source.frameId && (!source.documentId || frame.documentId === source.documentId))));
    const results = await Promise.allSettled(allowed.map(async (frame) => {
      const id = frame.documentId ?? frame.frameId + ":" + frame.url;
      let target = injected.get(id);
      if (!target) {
        target = await inject(tab.id, frame);
        injected.set(id, target);
      }
      const scan = await sendToFrame(tab.id, target, "scan", { expectedUrl: target.url });
      if (!scan.report || typeof scan.documentKey !== "string") {
        throw new RoutingError("invalid-response", "The autofill script returned an incomplete form scan. Detect fields again.");
      }
      return { ...scan, target: { ...target, documentKey: scan.documentKey, formKey: scan.report.formKey } };
    }));
    const scans = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const ranked = scans.filter((scan) => priority(scan) >= 0)
      .sort((left, right) => priority(right) - priority(left));
    const top = scans.find(({ target }) => target.frameId === 0);
    if (ranked.length && priority(ranked[0]) === priority(ranked[1] ?? { report: {} })) {
      throw new RoutingError("ambiguous-frame", "Multiple application forms are open in different frames. Open the intended application on its own tab.");
    }
    if (ranked.length && priority(ranked[0]) > 0) return ranked[0];
    if (!origin && embeddedAccess.length) {
      return {
        embeddedAccess,
        report: { ats: embeddedAccess[0].ats, formKey: null, fields: [], counts: { total: 0 } },
      };
    }
    const relevantError = results.find((result, index) => result.status === "rejected" &&
      (allowed[index].frameId === 0 || embeddedApplicationProvider(new URL(allowed[index].url, allowed[index].origin))));
    if (top?.report.ats?.embeddedOnly || allowed.some(({ frameId }) => frameId !== 0)) {
      end = Math.max(end, start + waitMs + 1500);
    }
    last = ranked[0] ?? relevantError?.reason ?? top ?? scans[0];
    if (Date.now() < end) await new Promise((resolve) => setTimeout(resolve, loaderDelay));
  } while (Date.now() < end);
  if (last instanceof Error) throw last;
  return last ?? { report: { ats: null, formKey: null, fields: [], counts: { total: 0 } } };
}

export async function assertFrameAvailable(tab, target) {
  // Chrome documents are immutable identities. Older browsers also have the isolated
  // receiver token and frame URL to distinguish navigation and reused frame IDs.
  const listed = await chrome.webNavigation?.getAllFrames({ tabId: tab.id });
  if (listed && !listed.some((frame) => frame.frameId === target.frameId && frame.url === target.url &&
      (!target.documentId || frame.documentId === target.documentId))) throw staleFrame();
  if (target.origin && target.origin !== new URL(tab.url).origin &&
      !await chrome.permissions.contains({ origins: [permissionPattern(target.origin)] })) {
    throw new RoutingError("site-permission", "Access to the embedded application was removed. Detect fields to grant access again.");
  }
}

export async function scanTarget(tab, target) {
  await assertFrameAvailable(tab, target);
  const scan = await sendToFrame(tab.id, target, "scan", { expectedUrl: target.url, documentKey: target.documentKey });
  if (scan.report?.formKey !== target.formKey || scan.documentKey !== target.documentKey) throw staleFrame();
  return { ...scan, target };
}
