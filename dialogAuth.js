"use strict";

/**
 * Handles Minecraft 1.21.6+ native Dialog UI authentication (`show_dialog` -> `custom_click_action`).
 * Works in both the `configuration` state (pre-join/limbo auth) and the `play` state (post-join auth).
 */

const NEGATIVE_BUTTON_RE =
  /\b(quit|exit|cancel|disconnect|leave|back|close|no|abort|decline|forgot|reset|help|discord|website|store|skip)\b/i;

const LOGIN_BUTTON_RE =
  /\b(login|log\s*in|sign\s*in|authenticate|verify|submit|confirm|continue|enter|done|join|ok)\b/i;

const REGISTER_BUTTON_RE =
  /\b(register|sign\s*up|create|submit|confirm|continue|enter|done|join|ok)\b/i;

const PASSWORD_FIELD_RE =
  /\b(pass(word)?|pwd|pin|secret|passcode|confirm|repeat|retype|re-?enter)\b/i;

const USERNAME_FIELD_RE = /\b(user(name)?|nick(name)?|player)\b/i;

const EMAIL_FIELD_RE = /\b(e-?mail|mail)\b/i;

const AUTH_CONTEXT_RE =
  /\b(login|log\s*in|sign\s*in|register|sign\s*up|password|authenticate|verification\s*required|verify\s*your|authme|nlogin|limboauth|enter\s*(your\s*)?password)\b|로그인|비밀번호|লগইন|পাসওয়ার্ড/i;

const REGISTER_CONTEXT_RE =
  /\b(register|sign\s*up|create\s*(an?\s*)?(account|password)|new\s*password|not\s*registered|confirm\s*password|repeat\s*password|re-?enter\s*password)\b/i;

const NBT_TAG_ID = {
  end: 0,
  byte: 1,
  short: 2,
  int: 3,
  long: 4,
  float: 5,
  double: 6,
  byteArray: 7,
  string: 8,
  list: 9,
  compound: 10,
  intArray: 11,
  longArray: 12,
};

function encodeVarInt(value) {
  let n = value >>> 0;
  const bytes = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    bytes.push(b);
  } while (n !== 0);
  return Buffer.from(bytes);
}

function encodeU16BE(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n, 0);
  return b;
}

function encodeI32BE(n) {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n | 0, 0);
  return b;
}

function encodeI64BE(val) {
  const b = Buffer.alloc(8);
  if (typeof val === "bigint") {
    b.writeBigInt64BE(val, 0);
  } else if (Array.isArray(val) && val.length === 2) {
    // prismarine-nbt 2.x represents TAG_Long as [highSigned32, lowSigned32]
    b.writeInt32BE(val[0] | 0, 0);
    b.writeInt32BE(val[1] | 0, 4);
  } else {
    b.writeBigInt64BE(BigInt(Math.trunc(Number(val) || 0)), 0);
  }
  return b;
}

function serializeNbtPayload(type, value) {
  switch (type) {
    case "end":
      return Buffer.alloc(0);
    case "byte": {
      const b = Buffer.alloc(1);
      b.writeInt8(value | 0, 0);
      return b;
    }
    case "short": {
      const b = Buffer.alloc(2);
      b.writeInt16BE(value | 0, 0);
      return b;
    }
    case "int":
      return encodeI32BE(value);
    case "long":
      return encodeI64BE(value);
    case "float": {
      const b = Buffer.alloc(4);
      b.writeFloatBE(Number(value) || 0, 0);
      return b;
    }
    case "double": {
      const b = Buffer.alloc(8);
      b.writeDoubleBE(Number(value) || 0, 0);
      return b;
    }
    case "byteArray": {
      const arr = Buffer.isBuffer(value)
        ? value
        : Buffer.from(Array.isArray(value) ? value : []);
      return Buffer.concat([encodeI32BE(arr.length), arr]);
    }
    case "string": {
      const strBuf = Buffer.from(String(value ?? ""), "utf8");
      return Buffer.concat([encodeU16BE(strBuf.length), strBuf]);
    }
    case "list": {
      const elemType = (value && value.type) || "end";
      const elemId = NBT_TAG_ID[elemType] ?? 0;
      const items = value && Array.isArray(value.value) ? value.value : [];
      const parts = [Buffer.from([elemId]), encodeI32BE(items.length)];
      for (const item of items) {
        const rawVal =
          item &&
          typeof item === "object" &&
          item.type === elemType &&
          "value" in item
            ? item.value
            : item;
        parts.push(serializeNbtPayload(elemType, rawVal));
      }
      return Buffer.concat(parts);
    }
    case "compound": {
      const parts = [];
      if (value && typeof value === "object") {
        for (const [k, entry] of Object.entries(value)) {
          if (!entry || typeof entry !== "object" || !entry.type) continue;
          const tagId = NBT_TAG_ID[entry.type];
          if (tagId == null || tagId === 0) continue;
          const keyBuf = Buffer.from(k, "utf8");
          parts.push(
            Buffer.from([tagId]),
            encodeU16BE(keyBuf.length),
            keyBuf,
            serializeNbtPayload(entry.type, entry.value),
          );
        }
      }
      parts.push(Buffer.from([0x00])); // TAG_End
      return Buffer.concat(parts);
    }
    case "intArray": {
      const items = Array.isArray(value) ? value : [];
      const parts = [encodeI32BE(items.length)];
      for (const item of items) parts.push(encodeI32BE(item));
      return Buffer.concat(parts);
    }
    case "longArray": {
      const items = Array.isArray(value) ? value : [];
      const parts = [encodeI32BE(items.length)];
      for (const item of items) parts.push(encodeI64BE(item));
      return Buffer.concat(parts);
    }
    default:
      throw new Error(`Unsupported NBT tag type: ${type}`);
  }
}

/**
 * Serialize a root NBT tag using Java 1.20.2+ network (anonymous) format:
 * [u8 tagType][payload] — NO root name prefix.
 */
function serializeAnonymousNbt(tag) {
  if (!tag || typeof tag !== "object" || !tag.type || tag.type === "end") {
    return Buffer.from([0x00]);
  }
  const tagId = NBT_TAG_ID[tag.type];
  if (tagId == null) {
    throw new Error(`Unsupported root NBT tag type: ${tag.type}`);
  }
  return Buffer.concat([
    Buffer.from([tagId]),
    serializeNbtPayload(tag.type, tag.value),
  ]);
}

function getCustomClickPacketId(client) {
  const state = client.protocolState || client.state || "configuration";
  // Attempt exact lookup from minecraft-data for the active protocol version.
  try {
    if (client.version) {
      const mcData = require("minecraft-data")(client.version);
      const mappings =
        mcData?.protocol?.[state]?.toServer?.types?.packet?.[1]?.[0]?.type?.[1]
          ?.mappings;
      if (mappings) {
        const found = Object.entries(mappings).find(
          ([, name]) => name === "custom_click_action",
        );
        if (found) return Number(found[0]);
      }
    }
  } catch (_) {
    // fallback below
  }
  // Verified across Minecraft 1.21.6 - 1.21.11
  return state === "play" ? 0x41 : 0x08;
}

/**
 * Workaround for upstream PrismarineJS/minecraft-data bug (#1196, #1222, #1230):
 * minecraft-data defines `custom_click_action.nbt` as `option(anonymousNbt)`,
 * which omits the required VarInt length prefix and writes a boolean byte instead.
 *
 * Official Mojang 1.21.6-1.21.11 wire format (ServerboundCustomClickActionPacket):
 *   [VarInt packetId]
 *   [VarInt idLen][UTF-8 id]
 *   [VarInt payloadLen][anonymousNbt OR 0x00 (TAG_End) when absent]
 */
function writeCustomClickAction(client, id, nbtTag) {
  const idBuf = Buffer.from(id, "utf8");
  const payloadBuf =
    nbtTag != null ? serializeAnonymousNbt(nbtTag) : Buffer.from([0x00]);
  const packetId = getCustomClickPacketId(client);

  const rawPacket = Buffer.concat([
    encodeVarInt(packetId),
    encodeVarInt(idBuf.length),
    idBuf,
    encodeVarInt(payloadBuf.length),
    payloadBuf,
  ]);

  if (typeof client.writeRaw === "function") {
    client.writeRaw(rawPacket);
    return rawPacket.length;
  }

  // Fallback for mocked/non-standard clients without writeRaw
  client.write("custom_click_action", { id, nbt: nbtTag ?? undefined });
  return rawPacket.length;
}

function normalizeId(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/^minecraft:/, "");
}

function tryParseJsonComponent(str) {
  const trimmed = str.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return str;
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    return str;
  }
}

/**
 * Flatten a Minecraft TextComponent represented as NBT, JSON string, or plain object.
 */
function extractText(node) {
  if (node == null) return "";
  if (typeof node === "string") {
    const parsed = tryParseJsonComponent(node);
    return parsed === node ? node : extractText(parsed);
  }
  if (typeof node === "number" || typeof node === "boolean") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (typeof node === "object") {
    // NBT typed wrapper: { type, value }
    if ("type" in node && "value" in node && typeof node.type === "string") {
      if (node.type === "list") {
        return getListItems(node).map(extractText).join("");
      }
      if (node.type === "compound") {
        return extractText(node.value);
      }
      if (node.type === "string") {
        return extractText(node.value);
      }
      if (
        node.type === "byte" ||
        node.type === "short" ||
        node.type === "int" ||
        node.type === "float" ||
        node.type === "double" ||
        node.type === "long"
      ) {
        return String(node.value);
      }
      return "";
    }

    // Plain object or unwrapped compound map
    const parts = [];
    if (node.text != null) parts.push(extractText(node.text));
    if (node.translate != null && node.text == null) {
      parts.push(extractText(node.fallback || node.translate));
    }
    if (node.with != null) parts.push(extractText(node.with));
    if (node.contents != null) parts.push(extractText(node.contents));
    if (node.extra != null) parts.push(extractText(node.extra));
    return parts.join("");
  }
  return "";
}

/**
 * Convert an NBT tag tree ({ type, value }) into plain JS values for easy inspection.
 */
function nbtToPlain(tag) {
  if (tag == null) return tag;
  if (typeof tag !== "object" || Array.isArray(tag)) return tag;
  if (!("type" in tag) || !("value" in tag) || typeof tag.type !== "string") {
    const out = {};
    for (const [k, v] of Object.entries(tag)) {
      out[k] = nbtToPlain(v);
    }
    return out;
  }

  switch (tag.type) {
    case "compound": {
      const out = {};
      if (tag.value && typeof tag.value === "object") {
        for (const [k, v] of Object.entries(tag.value)) {
          out[k] = nbtToPlain(v);
        }
      }
      return out;
    }
    case "list": {
      return getListItems(tag).map(nbtToPlain);
    }
    default:
      return tag.value;
  }
}

function getCompoundMap(tag) {
  if (!tag || typeof tag !== "object") return null;
  if (tag.type === "compound" && tag.value && typeof tag.value === "object") {
    return tag.value;
  }
  return null;
}

function getListItems(tag) {
  if (!tag || typeof tag !== "object") return [];
  if (tag.type === "list" && tag.value && Array.isArray(tag.value.value)) {
    const elemType = tag.value.type;
    return tag.value.value.map((item) => {
      // prismarine-nbt stores list elements UNWRAPPED (e.g. compound list items
      // are raw maps `{ key: { type, value } }`, not `{ type: "compound", value: ... }`).
      if (
        elemType &&
        elemType !== "end" &&
        !(
          item &&
          typeof item === "object" &&
          item.type === elemType &&
          "value" in item
        )
      ) {
        return { type: elemType, value: item };
      }
      return item;
    });
  }
  return [];
}

function cloneTag(tag) {
  if (tag == null || typeof tag !== "object") return tag;
  if (Array.isArray(tag)) return tag.map(cloneTag);
  const out = {};
  for (const [k, v] of Object.entries(tag)) {
    out[k] = cloneTag(v);
  }
  return out;
}

function parseDialog(rawDialogNbt) {
  const root = getCompoundMap(rawDialogNbt);
  if (!root) return null;

  const dialogType = normalizeId(extractText(root.type));
  const titleText = extractText(root.title).trim();

  const bodyItems = getListItems(root.body);
  const bodyText = (
    bodyItems.length > 0
      ? bodyItems.map(extractText)
      : root.body
        ? [extractText(root.body)]
        : []
  )
    .filter(Boolean)
    .join(" ")
    .trim();

  const rawInputs = getListItems(root.inputs);
  const inputs = rawInputs
    .map((entry) => {
      const m = getCompoundMap(entry);
      if (!m) return null;
      const plain = nbtToPlain(entry);
      return {
        type: normalizeId(plain.type || "text"),
        key: typeof plain.key === "string" ? plain.key : "",
        label: extractText(m.label).trim(),
        initial: plain.initial,
        onTrue: plain.on_true,
        onFalse: plain.on_false,
        start: plain.start,
        options: Array.isArray(plain.options) ? plain.options : [],
      };
    })
    .filter((i) => i && i.key);

  const buttons = [];
  const pushButton = (slot, rawBtn) => {
    const m = getCompoundMap(rawBtn);
    if (!m) return;
    const rawAction = getCompoundMap(m.action);
    buttons.push({
      slot,
      label: extractText(m.label).trim(),
      actionType: rawAction ? normalizeId(extractText(rawAction.type)) : "",
      rawAction: m.action || null,
    });
  };

  if (root.yes) pushButton("yes", root.yes);
  if (root.no) pushButton("no", root.no);
  if (root.action) pushButton("action", root.action);
  const actionList = getListItems(root.actions);
  actionList.forEach((btn, idx) => pushButton(`actions[${idx}]`, btn));

  return {
    type: dialogType,
    title: titleText,
    body: bodyText,
    inputs,
    buttons,
  };
}

function isTextInput(input) {
  return (
    input.type === "text" || input.type === "string" || input.type === ""
  );
}

function isPasswordLikeInput(input) {
  if (!isTextInput(input)) return false;
  const info = `${input.key} ${input.label}`;
  return PASSWORD_FIELD_RE.test(info) || /pass|pwd/i.test(info);
}

function isAuthDialog(dialog) {
  if (!dialog) return false;
  const textInputs = dialog.inputs.filter(isTextInput);
  if (textInputs.length === 0) return false;

  const hasPasswordField = textInputs.some(isPasswordLikeInput);
  const combined = [
    dialog.title,
    dialog.body,
    ...dialog.inputs.map((i) => `${i.key} ${i.label}`),
    ...dialog.buttons.map((b) => b.label),
  ].join(" ");

  return hasPasswordField || AUTH_CONTEXT_RE.test(combined);
}

function detectAuthMode(dialog) {
  const passwordInputs = dialog.inputs.filter(isPasswordLikeInput);
  const combined = [
    dialog.title,
    dialog.body,
    ...dialog.inputs.map((i) => `${i.key} ${i.label}`),
  ].join(" ");

  if (passwordInputs.length >= 2 || REGISTER_CONTEXT_RE.test(combined)) {
    return "register";
  }
  return "login";
}

function chooseSubmitButton(dialog, mode) {
  const preferredRe =
    mode === "register" ? REGISTER_BUTTON_RE : LOGIN_BUTTON_RE;
  const runnableTypes = new Set([
    "dynamic/custom",
    "custom",
    "dynamic/run_command",
    "run_command",
  ]);

  let best = null;
  let bestScore = -Infinity;

  for (const btn of dialog.buttons) {
    if (NEGATIVE_BUTTON_RE.test(btn.label)) continue;

    let score = 0;
    if (preferredRe.test(btn.label)) score += 10;
    if (runnableTypes.has(btn.actionType)) score += 5;
    if (btn.slot === "yes") score += 3;
    else if (btn.slot === "action") score += 2;
    else if (btn.slot.startsWith("actions[")) score += 1;

    if (score > bestScore) {
      bestScore = score;
      best = btn;
    }
  }

  return best;
}

function buildInputValues(inputs, credentials) {
  const username = credentials.username || "";
  const password = credentials.password || "";
  const textInputs = inputs.filter(isTextInput);

  const plainMap = {};
  const nbtFields = {};

  for (const input of inputs) {
    if (isTextInput(input)) {
      const info = `${input.key} ${input.label}`;
      let val = "";

      if (USERNAME_FIELD_RE.test(info) && !isPasswordLikeInput(input)) {
        val = username;
      } else if (isPasswordLikeInput(input) || textInputs.length === 1) {
        val = password;
      } else if (EMAIL_FIELD_RE.test(info)) {
        val = typeof input.initial === "string" ? input.initial : "";
      } else if (typeof input.initial === "string") {
        val = input.initial;
      }

      plainMap[input.key] = val;
      nbtFields[input.key] = { type: "string", value: val };
    } else if (input.type === "boolean") {
      const boolVal = Boolean(input.initial);
      const onTrue = typeof input.onTrue === "string" ? input.onTrue : "true";
      const onFalse =
        typeof input.onFalse === "string" ? input.onFalse : "false";
      plainMap[input.key] = boolVal ? onTrue : onFalse;
      nbtFields[input.key] = { type: "byte", value: boolVal ? 1 : 0 };
    } else if (input.type === "number_range") {
      const numVal =
        typeof input.initial === "number"
          ? input.initial
          : typeof input.start === "number"
            ? input.start
            : 0;
      plainMap[input.key] = String(numVal);
      nbtFields[input.key] = { type: "float", value: numVal };
    } else if (input.type === "single_option") {
      let chosen = "";
      if (input.options.length > 0) {
        const initOpt = input.options.find(
          (o) =>
            o &&
            typeof o === "object" &&
            (o.initial === true || o.initial === 1),
        );
        const firstOpt = initOpt || input.options[0];
        if (typeof firstOpt === "string") chosen = firstOpt;
        else if (firstOpt && typeof firstOpt.id === "string") {
          chosen = firstOpt.id;
        }
      }
      plainMap[input.key] = chosen;
      nbtFields[input.key] = { type: "string", value: chosen };
    }
  }

  return { plainMap, nbtFields };
}

function buildDynamicCustomPayload(rawAction, nbtFields) {
  const actionMap = getCompoundMap(rawAction);
  const merged = {};

  const additionsMap = actionMap ? getCompoundMap(actionMap.additions) : null;
  if (additionsMap) {
    for (const [k, v] of Object.entries(additionsMap)) {
      merged[k] = cloneTag(v);
    }
  }

  for (const [k, v] of Object.entries(nbtFields)) {
    merged[k] = cloneTag(v);
  }

  return { type: "compound", value: merged };
}

function applyCommandTemplate(template, plainMap) {
  return template.replace(/\$\(([^)]+)\)/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(plainMap, key) ? plainMap[key] : "",
  );
}

/**
 * Resolve the raw dialog NBT compound from a `show_dialog` packet.
 * Handles both `configuration` state (direct anonymousNbt) and `play` state (registryEntryHolder).
 */
function resolveDialogNbt(packet, dialogRegistry, dialogRegistryByKey) {
  if (!packet || !packet.dialog) return null;
  const d = packet.dialog;

  // configuration state: packet.dialog is anonymousNbt compound
  if (d.type === "compound" && d.value) return d;

  // play state: registryEntryHolder inline form -> { data: anonymousNbt }
  if (d.data && d.data.type === "compound" && d.data.value) return d.data;

  // play state: registryEntryHolder reference form -> { dialog: index }
  if (typeof d.dialog === "number") {
    return dialogRegistry.get(d.dialog) || null;
  }

  if (typeof d === "string") {
    return dialogRegistryByKey.get(d) || null;
  }

  return null;
}

/**
 * Attach dialog auto-authentication listeners directly to `bot._client` so it catches
 * dialogs both before `spawn` (configuration phase) and after `spawn` (play phase).
 */
function setupDialogAuth(bot, config, addLog) {
  const log = typeof addLog === "function" ? addLog : console.log;
  const state = {
    handled: false,
    attempts: 0,
    lastSubmitAt: 0,
  };

  const authCfg = config && config.utils && config.utils["auto-auth"];
  if (!authCfg || !authCfg.enabled) {
    return state;
  }

  const client = bot && bot._client;
  if (!client || typeof client.on !== "function") {
    return state;
  }

  const password = String(authCfg.password || "");
  const username =
    (config["bot-account"] && config["bot-account"].username) ||
    bot.username ||
    "";
  const maxAttempts =
    typeof authCfg["max-dialog-attempts"] === "number"
      ? authCfg["max-dialog-attempts"]
      : 2;
  const submitDelayMs =
    typeof authCfg["dialog-delay"] === "number" ? authCfg["dialog-delay"] : 0;
  const retryCooldownMs = 1500;

  const dialogRegistry = new Map();
  const dialogRegistryByKey = new Map();
  let pendingTimer = null;
  let queuedCommand = null;

  const clearPending = () => {
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const sendCommandWhenReady = (cmd) => {
    const normalized = cmd.startsWith("/") ? cmd : `/${cmd}`;
    if (client.state === "play" && typeof bot.chat === "function") {
      bot.chat(normalized);
      return true;
    }
    queuedCommand = normalized;
    return false;
  };

  bot.once("spawn", () => {
    if (queuedCommand) {
      const cmd = queuedCommand;
      queuedCommand = null;
      setTimeout(() => {
        if (!client.ended && typeof bot.chat === "function") {
          bot.chat(cmd);
          log("[Auth] Sent queued dialog login command.");
        }
      }, 300);
    }
  });

  client.on("registry_data", (packet) => {
    if (!packet || !Array.isArray(packet.entries)) return;
    const regId = normalizeId(packet.id);
    if (regId !== "dialog") return;

    dialogRegistry.clear();
    dialogRegistryByKey.clear();
    packet.entries.forEach((entry, idx) => {
      if (entry && entry.value && entry.value.type === "compound") {
        dialogRegistry.set(idx, entry.value);
        if (entry.key) dialogRegistryByKey.set(entry.key, entry.value);
      }
    });
  });

  client.on("clear_dialog", () => {
    clearPending();
    log("[Auth] Server cleared active dialog.");
  });

  client.on("state", () => {
    // Cancel any pending submission tied to the previous protocol state
    clearPending();
  });

  client.on("disconnect", (packet) => {
    const reason =
      packet && packet.reason != null
        ? extractText(packet.reason) || JSON.stringify(packet.reason)
        : "unknown";
    if (client.state === "configuration") {
      log(`[Auth] Disconnected during configuration: ${reason}`);
    }
  });

  client.on("show_dialog", (packet) => {
    try {
      const rawDialog = resolveDialogNbt(
        packet,
        dialogRegistry,
        dialogRegistryByKey,
      );
      if (!rawDialog) {
        log("[Auth] Received show_dialog packet with unknown/empty dialog data.");
        return;
      }

      const dialog = parseDialog(rawDialog);
      if (!dialog) {
        log("[Auth] Could not parse show_dialog NBT payload.");
        return;
      }

      if (!isAuthDialog(dialog)) {
        const btnLabels = dialog.buttons.map((b) => b.label).join(", ");
        log(
          `[Auth] Received non-auth dialog "${dialog.title || "(untitled)"}" (type: ${dialog.type || "unknown"}, inputs: ${dialog.inputs.length}, buttons: [${btnLabels}]) — ignoring.`,
        );
        return;
      }

      if (!password) {
        log(
          `[Auth] Login dialog "${dialog.title || "(untitled)"}" detected, but auto-auth password is empty in settings.json.`,
        );
        return;
      }

      const now = Date.now();
      if (state.attempts >= maxAttempts) {
        log(
          `[Auth] Login dialog "${dialog.title || "(untitled)"}" appeared again after ${state.attempts} attempt(s) — check password in settings.json.`,
        );
        return;
      }
      if (pendingTimer || now - state.lastSubmitAt < retryCooldownMs) {
        return;
      }

      const mode = detectAuthMode(dialog);
      const button = chooseSubmitButton(dialog, mode);
      if (!button) {
        log(
          `[Auth] Detected ${mode} dialog "${dialog.title || "(untitled)"}", but no safe submit button was found (buttons: ${dialog.buttons.map((b) => b.label).join(", ")}).`,
        );
        return;
      }

      const { plainMap, nbtFields } = buildInputValues(dialog.inputs, {
        username,
        password,
      });
      const actionMap = getCompoundMap(button.rawAction);
      const actionType = button.actionType;
      const actionId = actionMap ? extractText(actionMap.id).trim() : "";

      log(
        `[Auth] Detected ${mode} dialog "${dialog.title || "(untitled)"}" (state: ${client.state || "unknown"}, button: "${button.label}", action: ${actionType || "none"}).`,
      );

      const expectedState = client.protocolState || client.state || "configuration";
      const submitNow = () => {
        pendingTimer = null;
        if (client.ended) return;
        const currentState = client.protocolState || client.state || expectedState;
        if (
          (actionType === "dynamic/custom" || actionType === "custom") &&
          currentState !== expectedState
        ) {
          log(
            `[Auth] Skipped stale dialog submission (state changed ${expectedState} -> ${currentState}).`,
          );
          return;
        }

        try {
          if (actionType === "dynamic/custom") {
            if (!actionId) {
              log("[Auth] dynamic/custom dialog action is missing an id.");
              return;
            }
            const payload = buildDynamicCustomPayload(
              button.rawAction,
              nbtFields,
            );
            const byteLen = writeCustomClickAction(client, actionId, payload);
            state.handled = true;
            state.attempts++;
            state.lastSubmitAt = Date.now();
            log(
              `[Auth] Submitted ${mode} dialog via custom_click_action (id: ${actionId}, fields: [${Object.keys(nbtFields).join(", ")}], bytes: ${byteLen}).`,
            );
          } else if (actionType === "custom") {
            if (!actionId) {
              log("[Auth] custom dialog action is missing an id.");
              return;
            }
            const staticPayload =
              actionMap && actionMap.payload != null
                ? cloneTag(actionMap.payload)
                : null;
            const byteLen = writeCustomClickAction(
              client,
              actionId,
              staticPayload,
            );
            state.handled = true;
            state.attempts++;
            state.lastSubmitAt = Date.now();
            log(
              `[Auth] Submitted ${mode} dialog via custom_click_action (id: ${actionId}, bytes: ${byteLen}).`,
            );
          } else if (actionType === "dynamic/run_command") {
            const template = actionMap ? extractText(actionMap.template) : "";
            if (!template) {
              log("[Auth] dynamic/run_command dialog action is missing template.");
              return;
            }
            const cmd = applyCommandTemplate(template, plainMap);
            const sent = sendCommandWhenReady(cmd);
            state.handled = true;
            state.attempts++;
            state.lastSubmitAt = Date.now();
            log(
              sent
                ? `[Auth] Submitted ${mode} dialog via command.`
                : `[Auth] Queued ${mode} dialog command until spawn.`,
            );
          } else if (actionType === "run_command") {
            const cmd = actionMap ? extractText(actionMap.command) : "";
            if (!cmd) {
              log("[Auth] run_command dialog action is missing command.");
              return;
            }
            const sent = sendCommandWhenReady(cmd);
            state.handled = true;
            state.attempts++;
            state.lastSubmitAt = Date.now();
            log(
              sent
                ? `[Auth] Submitted ${mode} dialog via run_command.`
                : `[Auth] Queued ${mode} dialog run_command until spawn.`,
            );
          } else {
            log(
              `[Auth] Unsupported dialog button action type: "${actionType || "none"}".`,
            );
          }
        } catch (err) {
          log(`[Auth] Error submitting dialog: ${err.message}`);
        }
      };

      if (submitDelayMs <= 0) {
        submitNow();
      } else {
        pendingTimer = setTimeout(submitNow, submitDelayMs);
      }
    } catch (err) {
      log(`[Auth] Error handling show_dialog packet: ${err.message}`);
    }
  });

  bot.on("end", () => {
    clearPending();
    queuedCommand = null;
  });
  bot.on("kicked", () => {
    clearPending();
    queuedCommand = null;
  });

  return state;
}

module.exports = {
  setupDialogAuth,
  extractText,
  nbtToPlain,
  parseDialog,
  isAuthDialog,
  detectAuthMode,
  chooseSubmitButton,
  buildInputValues,
  buildDynamicCustomPayload,
  applyCommandTemplate,
  resolveDialogNbt,
  serializeAnonymousNbt,
  writeCustomClickAction,
};
