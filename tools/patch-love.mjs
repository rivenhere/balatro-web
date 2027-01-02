#!/usr/bin/env bun
/**
 * Build this project's public/game/love/game.love from a "web port" Balatro game.love.
 *
 * Usage:
 *   bun run build:love -- <base-game.love> [--assets <reference-game.love>] [--out <path>] [--no-split]
 *
 * This repository does not include the game itself. base must be a ported game.love carrying the
 * web_patches.lua web bridge (e.g. built from a legitimate copy with W0W53R/web-balatro).
 *
 * Patches applied:
 *   - leaderboard/progress reporting fields (slot/profile_name/all_unlocked), save flush notification (fs-dirty),
 *     language bridge (lang), main-menu leaderboard entry, hiding the "Video" settings tab
 *   - main-menu profile entry -> web-balatro:profile: (personal center)
 *   - 15-language support, main-menu language switcher, TC/JP/KR fonts, P1/P2/P3 default names,
 *     three profile tabs, nickname input and "unlock all" button (v0.1 web port features)
 *   - --assets <path> copies the 13 extra localization lua files and 3 CJK fonts from a full
 *     reference game.love when base only ships en-us/zh_CN
 *
 * After building it:
 *   - writes game.love and splits it into game.love.part1 / game.love.part2 (matching main.js's part fallback)
 *   - updates GAME_VER in public/game/js/main.js to the first 10 hex chars of the output's SHA-256
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'public', 'game', 'love', 'game.love');
const MAIN_JS = path.join(ROOT, 'public', 'game', 'js', 'main.js');
// Marker for a package already patched by this script (written at the end of web_patches.lua), used to refuse double-patching
const PATCH_MARKER = '-- [balatro-web]';

// Main-menu leaderboard button (b_web_leaderboard) text per language
const LEADERBOARD_LABEL = {
  'en-us': 'LEADERBOARD', 'zh_CN': '排行榜', 'zh_TW': '排行榜',
  'de': 'RANGLISTE', 'es_ES': 'CLASIFICACIÓN', 'es_419': 'CLASIFICACIÓN',
  'fr': 'CLASSEMENT', 'id': 'PERINGKAT', 'it': 'CLASSIFICA',
  'ja': 'ランキング', 'ko': '순위표', 'nl': 'RANGLIJST',
  'pl': 'RANKING', 'pt_BR': 'CLASSIFICAÇÃO', 'ru': 'РЕЙТИНГ',
};

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { base: null, assets: null, out: DEFAULT_OUT, split: true, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--no-split') args.split = false;
    else if (a === '--out') args.out = path.resolve(argv[++i] ?? '');
    else if (a.startsWith('--out=')) args.out = path.resolve(a.slice(6));
    else if (a === '--assets') args.assets = path.resolve(argv[++i] ?? '');
    else if (a.startsWith('--assets=')) args.assets = path.resolve(a.slice(9));
    else if (a.startsWith('-')) throw new Error(`unknown option: ${a}`);
    else if (!args.base) args.base = path.resolve(a);
    else throw new Error(`unexpected argument: ${a}`);
  }
  return args;
}

const USAGE = `Usage: bun run build:love -- <base-game.love> [options]

base is a ported game.love carrying the web_patches.lua web bridge (e.g. built with W0W53R/web-balatro).

Options:
  --assets <path>    reference game.love supplying extra localization/font entries
  --out <path>       output path (default: public/game/love/game.love)
  --no-split         do not generate game.love.part1 / game.love.part2
  -h, --help         show this help`;

// ---------------------------------------------------------------------------
// Minimal ZIP read/write (preserves entry order and metadata; untouched entries reuse the original compressed data)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function readZip(buf) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('input is not a valid ZIP / game.love');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('corrupt ZIP central directory');
    const madeBy = buf.readUInt16LE(p + 4);
    const needed = buf.readUInt16LE(p + 6);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const time = buf.readUInt16LE(p + 12);
    const date = buf.readUInt16LE(p + 14);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const fnLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const intAttr = buf.readUInt16LE(p + 36);
    const extAttr = buf.readUInt32LE(p + 38);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + fnLen);
    const extra = Buffer.from(buf.subarray(p + 46 + fnLen, p + 46 + fnLen + extraLen));
    const comment = Buffer.from(buf.subarray(p + 46 + fnLen + extraLen, p + 46 + fnLen + extraLen + commentLen));

    if (buf.readUInt32LE(lho) !== 0x04034b50) throw new Error(`corrupt ZIP local header: ${name}`);
    const lfnLen = buf.readUInt16LE(lho + 26);
    const lexLen = buf.readUInt16LE(lho + 28);
    const localExtra = Buffer.from(buf.subarray(lho + 30 + lfnLen, lho + 30 + lfnLen + lexLen));
    const dataStart = lho + 30 + lfnLen + lexLen;

    entries.push({
      name, madeBy, needed, flags, method, time, date, crc, csize, usize,
      intAttr, extAttr, extra, comment, localExtra,
      comp: Buffer.from(buf.subarray(dataStart, dataStart + csize)),
    });
    p += 46 + fnLen + extraLen + commentLen;
  }
  return entries;
}

function readEntry(entry) {
  if (entry.data) return entry.data;
  if (entry.method === 0) return entry.comp;
  if (entry.method === 8) return inflateRawSync(entry.comp);
  throw new Error(`unsupported ZIP compression method ${entry.method}: ${entry.name}`);
}

function writeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    let comp = e.comp;
    let crc = e.crc;
    let usize = e.usize;
    if (!comp) {
      const data = e.data;
      comp = e.method === 0 ? data : deflateRawSync(data);
      crc = crc32(data);
      usize = data.length;
    }
    const nameBuf = Buffer.from(e.name, 'utf8');
    const localExtra = e.localExtra ?? e.extra ?? Buffer.alloc(0);
    const extra = e.extra ?? Buffer.alloc(0);
    const comment = e.comment ?? Buffer.alloc(0);
    const flags = (e.flags ?? 0) & ~0x8;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(e.needed ?? 20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(e.method, 8);
    local.writeUInt16LE(e.time, 10);
    local.writeUInt16LE(e.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(usize, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    chunks.push(local, nameBuf, localExtra, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(e.madeBy ?? 0x0014, 4);
    cen.writeUInt16LE(e.needed ?? 20, 6);
    cen.writeUInt16LE(flags, 8);
    cen.writeUInt16LE(e.method, 10);
    cen.writeUInt16LE(e.time, 12);
    cen.writeUInt16LE(e.date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(usize, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt16LE(extra.length, 30);
    cen.writeUInt16LE(comment.length, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(e.intAttr ?? 0, 36);
    cen.writeUInt32LE(e.extAttr ?? 0, 38);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf, extra, comment);

    offset += 30 + nameBuf.length + localExtra.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, eocd]);
}

// ---------------------------------------------------------------------------
// Text patches
// ---------------------------------------------------------------------------
function replaceOnce(text, oldStr, newStr, label) {
  const count = text.split(oldStr).length - 1;
  if (count !== 1) throw new Error(`${label}: expected exactly 1 match, found ${count}`);
  return text.replace(oldStr, () => newStr);
}

function replaceOnceOptional(files, name, oldStr, newStr, label) {
  const s = files[name];
  if (s === undefined) return;
  const count = s.split(oldStr).length - 1;
  if (count !== 1) {
    console.warn(`[build-love] ${label}: expected 1 match in ${name}, found ${count} (skipped)`);
    return;
  }
  files[name] = s.replace(oldStr, () => newStr);
}

function patchGlobals(files) {
  const oldStr = '    self.F_VIDEO_SETTINGS = true            --Let the player change their video settings';
  if (!files['globals.lua'].includes(oldStr)) return false;
  files['globals.lua'] = replaceOnce(
    files['globals.lua'],
    oldStr,
    '    self.F_VIDEO_SETTINGS = false           --web port: hide the Video settings tab (fullscreen/window modes are unavailable on the web)',
    'globals.lua',
  );
  return true;
}

/**
 * Personal-center entry: the main menu's bottom-right black icon (go_to_twitter) opens the
 * profile popup via the page bridge instead of an external URL. The base web port hard-codes
 * https://025060.xyz there; tolerate missing matches so foreign bases still build (the popup
 * then simply has no in-game entry point).
 */
function patchProfileEntry(files) {
  const name = 'functions/button_callbacks.lua';
  const s = files[name];
  if (s === undefined) return;
  // The base writes it as love.system.openURL( "https://690075.xyz" ) — spacing and quotes vary.
  const re = /love\.system\.openURL\(\s*(['"])(?:https?:\/\/)?(?:025060|690075)\.xyz\/?\1\s*\)/g;
  const matches = s.match(re) ?? [];
  if (matches.length !== 1) {
    console.warn(`[build-love] button_callbacks.lua (profile entry): expected 1 match, found ${matches.length} (skipped)`);
    return;
  }
  files[name] = s.replace(re, "love.system.openURL('web-balatro:profile:')");
}

/** Restore the full 15-language list and unlock switching in the main menu (v0.1 web port). */
function patchGameLanguages(files) {
  const name = 'game.lua';
  let s = files[name];
  if (s === undefined) return;
  const enLine = `            ['en-us'] = {font = 1, label = "English", key = 'en-us', button = "Language Feedback", warning = {'This language is still in Beta. To help us','improve it, please click on the feedback button.', 'Click again to confirm'}},\n`;
  const extraLangs = [
    `            ['de'] = {font = 6, label = "Deutsch", key = 'de', beta = nil, button = "Feedback zur Übersetzung", warning = {'Diese Übersetzung ist noch im Beta-Stadium. Willst du uns helfen,','sie zu verbessern? Dann klicke bitte auf die Feedback-Taste.', "Zum Bestätigen erneut klicken"}},`,
    `            ['es_419'] = {font = 6, label = "Español (México)", key = 'es_419', beta = nil, button = "Sugerencias de idioma", warning = {'Este idioma todavía está en Beta. Pulsa el botón','de sugerencias para ayudarnos a mejorarlo.', "Haz clic de nuevo para confirmar"}},`,
    `            ['es_ES'] = {font = 6, label = "Español (España)", key = 'es_ES', beta = nil, button = "Sugerencias de idioma", warning = {'Este idioma todavía está en Beta. Pulsa el botón','de sugerencias para ayudarnos a mejorarlo.', "Haz clic de nuevo para confirmar"}},`,
    `            ['fr'] = {font = 6, label = "Français", key = 'fr', beta = nil, button = "Partager votre avis", warning = {'La traduction française est encore en version bêta. ','Veuillez cliquer sur le bouton pour nous donner votre avis.', "Cliquez à nouveau pour confirmer"}},`,
    `            ['id'] = {font = 6, label = "Bahasa Indonesia", key = 'id', beta = true, button = "Umpan Balik Bahasa", warning = {'Bahasa ini masih dalam tahap Beta. Untuk membantu','kami meningkatkannya, silakan klik tombol umpan balik.', "Klik lagi untuk mengonfirmasi"}},`,
    `            ['it'] = {font = 6, label = "Italiano", key = 'it', beta = nil, button = "Feedback traduzione", warning = {'Questa traduzione è ancora in Beta. Per','aiutarci a migliorarla, clicca il tasto feedback', "Fai clic di nuovo per confermare"}},`,
    `            ['ja'] = {font = 5, label = "日本語", key = 'ja', beta = nil, button = "提案する", warning = {'この翻訳は現在ベータ版です。提案があった場合、','ボタンをクリックしてください。', "もう一度クリックして確認"}},`,
    `            ['ko'] = {font = 4, label = "한국어", key = 'ko', beta = nil, button = "번역 피드백", warning = {'이 언어는 아직 베타 단계에 있습니다. ','번역을 도와주시려면 피드백 버튼을 눌러주세요.', "다시 클릭해서 확인하세요"}},`,
    `            ['nl'] = {font = 6, label = "Nederlands", key = 'nl', beta = nil, button = "Taal suggesties", warning = {'Deze taal is nog in de Beta fase. Help ons het te ','verbeteren door op de suggestie knop te klikken.', "Klik opnieuw om te bevestigen"}},`,
    `            ['pl'] = {font = 6, label = "Polski", key = 'pl', beta = nil, button = "Wyślij uwagi do tłumaczenia", warning = {'Polska wersja językowa jest w fazie Beta. By pomóc nam poprawić',' jakość tłumaczenia, kliknij przycisk i podziel się swoją opinią i uwagami.', "Kliknij ponownie, aby potwierdzić"}},`,
    `            ['pt_BR'] = {font = 6, label = "Português", key = 'pt_BR', beta = nil, button = "Feedback de Tradução", warning = {'Esta tradução ainda está em Beta. Se quiser nos ajudar','a melhorá-la, clique no botão de feedback por favor', "Clique novamente para confirmar"}},`,
    `            ['ru'] = {font = 6, label = "Русский", key = 'ru', beta = true, button = "Отзыв о языке", warning = {'Этот язык все еще находится в Бета-версии. Чтобы помочь','нам его улучшить, пожалуйста, нажмите на кнопку обратной связи.', "Щелкните снова, чтобы подтвердить"}},`,
  ];
  const zhCnLine = `            ['zh_CN'] = {font = 2, label = "简体中文", key = 'zh_CN', beta = nil, button = "意见反馈", warning = {'这个语言目前尚为Beta版本。 请帮助我们改善翻译品质，','点击”意见反馈” 来提供你的意见。', "再次点击确认"}},\n`;
  const zhTwLine = `            ['zh_TW'] = {font = 3, label = "繁體中文", key = 'zh_TW', beta = nil, button = "意見回饋", warning = {'這個語言目前尚為Beta版本。請幫助我們改善翻譯品質，','點擊”意見回饋” 來提供你的意見。', "再按一下即可確認"}},\n`;

  if (!s.includes(enLine) || !s.includes(zhCnLine)) {
    console.warn('[build-love] game.lua: 15-language block not found (skipped)');
    return;
  }
  s = replaceOnce(s,
    'function Game:set_language()\n    if not self.LANGUAGES then ',
    "function Game:set_language()\n    -- web: legacy 'es' key -> official 'es_ES'\n    if G.SETTINGS.language == 'es' then G.SETTINGS.language = 'es_ES' end\n    if not self.LANGUAGES then ",
    'game.lua (es -> es_ES)',
  );
  s = replaceOnce(s, enLine, enLine + extraLangs.join('\n') + '\n', 'game.lua (extra languages)');
  s = replaceOnce(s, zhCnLine, zhCnLine + zhTwLine, 'game.lua (zh_TW)');
  const forcedZh = "    self.SETTINGS.language = 'zh_CN'  -- web 移植：仅简体中文";
  if (s.includes(forcedZh)) {
    s = replaceOnce(s, forcedZh,
      '    -- web 移植：允许主菜单切换简体中文 / English（默认 zh_CN 见上方）',
      'game.lua (allow language switch)');
  }
  files[name] = s;
}

/** Restore the v0.1 profile screens: P1/P2/P3 defaults, tabs, nickname input, unlock-all and language button. */
function patchProfileUi(files) {
  const name = 'functions/UI_definitions.lua';
  let ui = files[name];
  if (ui === undefined) return;

  const replace = (oldStr, newStr, label) => {
    try { ui = replaceOnce(ui, oldStr, newStr, `UI_definitions.lua (${label})`); }
    catch { console.warn(`[build-love] UI_definitions.lua (${label}): pattern not found (skipped)`); }
  };

  replace(
    'end\n\nfunction G.UIDEF.profile_select()\n  G.focused_profile = G.focused_profile or G.SETTINGS.profile or 1\n\n  local t =   create_UIBox_generic_options({padding = 0,contents ={\n      {n=G.UIT.R, config={align = "cm", padding = 0, draw_layer = 1, minw = 4}, nodes={\n        {n=G.UIT.R, config={align = "cm", padding = 0.1, no_fill = true}, nodes={\n      {n=G.UIT.O, config={id = \'tab_contents\', object = UIBox{definition = G.UIDEF.profile_option(1), config = {offset = {x=0,y=0}}}}}\n    }},\n      }},\n  }})\n',
    `end

-- web 移植：多存档标签页已开放（原版 1/2/3 档案位），切档/建档/删档后端逻辑本来就在。
G.WEB_SHOW_PROFILE_TABS = true

function G.UIDEF.profile_select()
  G.focused_profile = G.focused_profile or G.SETTINGS.profile or 1

  local tabs = {
      {
          label = 1,
          chosen = G.focused_profile == 1,
          tab_definition_function = G.UIDEF.profile_option,
          tab_definition_function_args = 1
      },
      {
          label = 2,
          chosen = G.focused_profile == 2,
          tab_definition_function = G.UIDEF.profile_option,
          tab_definition_function_args = 2
      },
      {
          label = 3,
          chosen = G.focused_profile == 3,
          tab_definition_function = G.UIDEF.profile_option,
          tab_definition_function_args = 3
      }
  }

  local tab_row = nil
  if G.WEB_SHOW_PROFILE_TABS then
    tab_row = create_tabs({tabs = tabs, snap_to_nav = true})
  else
    -- 前端隐藏多存档：只渲染当前档案位的配置页
    G.focused_profile = G.SETTINGS.profile or 1
    tab_row = {n=G.UIT.R, config={align = "cm", padding = 0.1, no_fill = true}, nodes={
      {n=G.UIT.O, config={id = 'tab_contents', object = UIBox{definition = G.UIDEF.profile_option(G.focused_profile), config = {offset = {x=0,y=0}}}}}
    }}
  end

  local t =   create_UIBox_generic_options({padding = 0,contents ={
      {n=G.UIT.R, config={align = "cm", padding = 0, draw_layer = 1, minw = 4}, nodes={
        tab_row
      }},
  }})
`,
    'profile tabs',
  );

  replace('      profile_data.name = profile_data.name or "彩奈"\n',
    '      profile_data.name = profile_data.name or ("P".._profile)\n', 'P1 default');

  replace('  G.PROFILES[_profile].name = profile_data and profile_data.name or \'\'\n\n  local lwidth, rwidth, scale = 1, 1, 1\n  G.CHECK_PROFILE_DATA = nil\n  local t = {n=G.UIT.ROOT, config={align = \'cm\', colour = G.C.CLEAR}, nodes={\n',
    `  G.PROFILES[_profile].name = profile_data and profile_data.name or ''

  local lwidth, rwidth, scale = 1, 1, 1
  G.CHECK_PROFILE_DATA = nil
  local t = {n=G.UIT.ROOT, config={align = 'cm', colour = G.C.CLEAR}, nodes={
    {n=G.UIT.R, config={align = 'cm',padding = 0.1, minh = 0.8}, nodes={
        ((_profile == G.SETTINGS.profile) or not profile_data) and {n=G.UIT.R, config={align = "cm"}, nodes={
        create_text_input({
          w = 4, max_length = 16, prompt_text = localize('k_enter_name'),
          ref_table = G.PROFILES[_profile], ref_value = 'name',extended_corpus = true, keyboard_offset = 1,
          callback = function() 
            G:save_settings()
            G.FILE_HANDLER.force = true
          end
        }),
      }} or {n=G.UIT.R, config={align = 'cm',padding = 0.1, minw = 4, r = 0.1, colour = G.C.BLACK, minh = 0.6}, nodes={
        {n=G.UIT.T, config={text = G.PROFILES[_profile].name, scale = 0.45, colour = G.C.WHITE}},
      }},
    }},
`,
    'nickname input',
  );

  replace(`              {n=G.UIT.T, config={text = _profile == G.SETTINGS.profile and localize('b_reset_profile') or localize('b_delete_profile'), scale = 0.3, colour = G.C.UI.TEXT_LIGHT}}
            }}
          }},
          nil,
        }},`,
    `              {n=G.UIT.T, config={text = _profile == G.SETTINGS.profile and localize('b_reset_profile') or localize('b_delete_profile'), scale = 0.3, colour = G.C.UI.TEXT_LIGHT}}
            }}
          }},
          (_profile == G.SETTINGS.profile and not G.PROFILES[G.SETTINGS.profile].all_unlocked) and {n=G.UIT.R, config={align = "cm", padding = 0, minh = 0.7}, nodes={
            {n=G.UIT.R, config={align = "cm", minw = 3, maxw = 4, minh = 0.6, padding = 0.2, r = 0.1, hover = true, colour = G.C.ORANGE,func = 'can_unlock_all', button = "unlock_all", shadow = true, focus_args = {nav = 'wide'}}, nodes={
              {n=G.UIT.T, config={text = localize('b_unlock_all'), scale = 0.3, colour = G.C.UI.TEXT_LIGHT}}
            }}
          }} or {n=G.UIT.R, config={align = "cm", minw = 3, maxw = 4, minh = 0.7}, nodes={
            G.PROFILES[_profile].all_unlocked and ((not G.F_NO_ACHIEVEMENTS) and {n=G.UIT.T, config={text = localize(G.F_TROPHIES and 'k_trophies_disabled' or 'k_achievements_disabled'), scale = 0.3, colour = G.C.UI.TEXT_LIGHT}} or 
              nil) or nil
          }},
        }},`,
    'unlock all button',
  );

  replace('  if (not G.PROFILES[G.SETTINGS.profile].name) or G.PROFILES[G.SETTINGS.profile].name == ("P"..G.SETTINGS.profile) then\n    G.PROFILES[G.SETTINGS.profile].name = "彩奈"\n  end\n',
    '  if not G.PROFILES[G.SETTINGS.profile].name then \n    G.PROFILES[G.SETTINGS.profile].name = "P"..G.SETTINGS.profile\n  end\n',
    'main menu P1 default',
  );

  replace("{n=G.UIT.T, config={ref_table = G.PROFILES[G.SETTINGS.profile], ref_value = 'name', scale = 0.4, colour = G.C.UI.TEXT_LIGHT, shadow = true}}",
    "{n=G.UIT.T, config={ref_table = G.PROFILES[G.SETTINGS.profile], ref_value = 'name', lang = G.LANGUAGES['zh_CN'], scale = 0.4, colour = G.C.UI.TEXT_LIGHT, shadow = true}}",
    'main menu name font',
  );

  replace('        false and {n=G.UIT.R, config = {align = "cm", padding = 0.2, r = 0.1, emboss = 0.1, colour = G.C.L_BLACK}, nodes={\n          {n=G.UIT.R, config={align = "cm", padding = 0.15, minw = 1, r = 0.1, hover = true, colour = mix_colours(G.C.WHITE, G.C.GREY, 0.2), button = \'language_selection\', shadow = true}, nodes={\n            {n=G.UIT.O, config={object = language}},\n            {n=G.UIT.T, config={text = G.LANG.label, scale = 0.4, colour = G.C.UI.TEXT_LIGHT, shadow = true}}\n          }}\n        }} or nil,',
    '        {n=G.UIT.R, config = {align = "cm", padding = 0.2, r = 0.1, emboss = 0.1, colour = G.C.L_BLACK}, nodes={\n          {n=G.UIT.R, config={align = "cm", padding = 0.15, minw = 1, r = 0.1, hover = true, colour = mix_colours(G.C.WHITE, G.C.GREY, 0.2), button = \'language_selection\', shadow = true}, nodes={\n            {n=G.UIT.O, config={object = language}},\n            {n=G.UIT.T, config={text = G.LANG.label, scale = 0.4, colour = G.C.UI.TEXT_LIGHT, shadow = true}}\n          }}\n        }},',
    'language switch button',
  );

  files[name] = ui;
}

function patchWebPatches(files) {
  let s = files['web_patches.lua'];

  // 1) Notify the page of the current UI language (language hook + one sync when opening the leaderboard)
  s = replaceOnce(
    s,
    'local function web_hook_game()\n    web_hook_controller()\n    web_hook_paste_buttons()\nend',
    'local web_last_lang = nil\n'
    + 'local function web_hook_lang()\n'
    + '    if not (G and G.SETTINGS) then return end\n'
    + '    local cur = G.SETTINGS.language\n'
    + '    if cur and cur ~= web_last_lang then\n'
    + '        -- only mark as seen when the bridge is live, so a missed notify is retried\n'
    + "        if web_bridge('lang', cur) then web_last_lang = cur end\n"
    + '    end\n'
    + 'end\n\n'
    + 'local function web_hook_game()\n    web_hook_controller()\n    web_hook_paste_buttons()\n    web_hook_lang()\nend',
    'web_patches.lua (lang hook)',
  );
  s = replaceOnce(
    s,
    "    love.system.openURL('web-balatro:leaderboard:')\nend",
    "    love.system.openURL('web-balatro:lang:' .. web_urlencode(tostring(G and G.SETTINGS and G.SETTINGS.language or 'zh_CN')))\n"
    + "    love.system.openURL('web-balatro:leaderboard:')\nend",
    'web_patches.lua (leaderboard lang)',
  );

  // 2) Score / progress reports carry slot, profile_name, all_unlocked
  s = replaceOnce(
    s,
    `        local payload = string.format(
            '{"name":"","score":%.0f,"ante":%d,"dollars":%d,"rounds":%d,"deck":"%s","win":%s,"date":"%s"}',
            score, math.floor(ante), math.floor(dollars), math.floor(rounds),
            web_json_escape(deck), tostring(win == true), os.date('!%Y-%m-%dT%H:%M:%SZ'))`,
    `        local prof = G.PROFILES and G.PROFILES[G.SETTINGS.profile]
        local slot = math.floor(tonumber(G.SETTINGS and G.SETTINGS.profile or 1) or 1)
        local payload = string.format(
            '{"name":"","score":%.0f,"ante":%d,"dollars":%d,"rounds":%d,"deck":"%s","win":%s,"date":"%s",' ..
            '"slot":%d,"profile_name":"%s","all_unlocked":%s}',
            score, math.floor(ante), math.floor(dollars), math.floor(rounds),
            web_json_escape(deck), tostring(win == true), os.date('!%Y-%m-%dT%H:%M:%SZ'),
            slot, web_json_escape(tostring(prof and prof.name or '')),
            tostring((prof and prof.all_unlocked) == true))`,
    'web_patches.lua (score payload)',
  );
  s = replaceOnce(
    s,
    `                '"jokers":[%s]}',`,
    `                '"jokers":[%s],"slot":%d,"profile_name":"%s","all_unlocked":%s}',`,
    'web_patches.lua (snapshot format)',
  );
  s = replaceOnce(
    s,
    `                web_rat(pr.discovered), web_rat(pr.challenges), web_rat(pr.joker_stickers), web_rat(pr.deck_stakes),
                table.concat(jarr, ','))`,
    `                web_rat(pr.discovered), web_rat(pr.challenges), web_rat(pr.joker_stickers), web_rat(pr.deck_stakes),
                table.concat(jarr, ','),
                math.floor(tonumber(G.SETTINGS and G.SETTINGS.profile or 1) or 1),
                web_json_escape(tostring(prof.name or '')),
                tostring(prof.all_unlocked == true))`,
    'web_patches.lua (snapshot args)',
  );
  s = s.replace(/\s*$/, '\n') + PATCH_MARKER + ' leaderboard/progress report fields, language bridge\n';
  files['web_patches.lua'] = s;
}

// The clipboard/input-bridge-only port (W0W53R/web-balatro) has no leaderboard/progress reporting or
// save flush notification in its web_patches.lua; append the hooks this project needs (score/progress reporting, fs-dirty, language bridge).
const WEB_EXTRA_LUA = String.raw`-- [balatro-web] Added by this project: leaderboard/progress reporting, save flush notification, language bridge
local function web_extra_json_escape(s)
    s = tostring(s or '')
    s = s:gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('\n', ' '):gsub('\r', '')
    return s
end

local function web_extra_urlencode(s)
    return (tostring(s or ''):gsub('[^%w%-_%.~]', function(ch)
        return string.format('%%%02X', string.byte(ch))
    end))
end

local function web_extra_rat(t)
    t = t or {}
    return string.format('{"h":%d,"o":%d}', tonumber(t.tally) or 0, tonumber(t.of) or 0)
end

function web_submit_score(win)
    local ok, err = pcall(function()
        local game = G.GAME
        if not game then return end
        local ante = tonumber(game.round_resets and game.round_resets.ante or 1) or 1
        local dollars = tonumber(game.dollars or 0) or 0
        local rounds = tonumber(game.round or 0) or 0
        -- Final score = total chips accumulated over the run (the score shown on the left in-game); late-game values can reach ~1e30
        local score = tonumber(game.chips or 0) or 0
        local deck = 'Red Deck'
        if game.selected_back and game.selected_back.effect and game.selected_back.effect.center then
            local c = game.selected_back.effect.center
            deck = c.loc_name or c.name or deck
        end
        local prof = G.PROFILES and G.PROFILES[G.SETTINGS.profile]
        local slot = math.floor(tonumber(G.SETTINGS and G.SETTINGS.profile or 1) or 1)
        local payload = string.format(
            '{"name":"","score":%.0f,"ante":%d,"dollars":%d,"rounds":%d,"deck":"%s","win":%s,"date":"%s",' ..
            '"slot":%d,"profile_name":"%s","all_unlocked":%s}',
            score, math.floor(ante), math.floor(dollars), math.floor(rounds),
            web_extra_json_escape(deck), tostring(win == true), os.date('!%Y-%m-%dT%H:%M:%SZ'),
            slot, web_extra_json_escape(tostring(prof and prof.name or '')),
            tostring((prof and prof.all_unlocked) == true))
        love.system.openURL('web-balatro:score-submit:' .. web_extra_urlencode(payload))
    end)
    if not ok then print('[web] submit score failed:', tostring(err)) end
end

function web_leaderboard_open()
    local ok, err = pcall(function()
        local prof = G.PROFILES and G.PROFILES[G.SETTINGS.profile]
        if prof then
            local cs = prof.career_stats or {}
            local hs = prof.high_scores or {}
            local pr = prof.progress or {}
            local function num(t, k) return tonumber(t and t[k] or 0) or 0 end
            local jlist = {}
            for key, u in pairs(prof.joker_usage or {}) do
                local disp = key
                local c = G.P_CENTERS[key]
                if c then
                    disp = c.name or key
                    local dset = c.set or 'Joker'
                    local ld = G.localization and G.localization.descriptions and G.localization.descriptions[dset]
                    if ld and ld[key] and ld[key].name then
                        local dn = ld[key].name
                        disp = (type(dn) == 'table') and table.concat(dn, ' ') or dn
                    end
                end
                local w, l = 0, 0
                if type(u.wins) == 'table' then for _, n in pairs(u.wins) do w = w + (tonumber(n) or 0) end end
                if type(u.losses) == 'table' then for _, n in pairs(u.losses) do l = l + (tonumber(n) or 0) end end
                jlist[#jlist + 1] = { n = disp, c = tonumber(u.count) or 0, w = w, l = l }
            end
            table.sort(jlist, function(a, b) return a.c > b.c end)
            if #jlist > 40 then
                for i = #jlist, 41, -1 do jlist[i] = nil end
            end
            local jarr = {}
            for _, j in ipairs(jlist) do
                jarr[#jarr + 1] = string.format('{"n":"%s","c":%d,"w":%d,"l":%d}',
                    web_extra_json_escape(j.n), j.c, j.w, j.l)
            end
            local slot = math.floor(tonumber(G.SETTINGS and G.SETTINGS.profile or 1) or 1)
            local payload = string.format(
                '{"name":"","career":{"wins":%d,"losses":%d,"rounds":%d,"hands":%d,"dollars":%d,' ..
                '"cards_played":%d,"discarded":%d,"shop_spent":%d,"rerolls":%d,"face_cards":%d},' ..
                '"best":{"hand":%d,"ante":%d,"round":%d,"money":%d,"streak":%d},' ..
                '"progress":{"discovered":%s,"challenges":%s,"joker_stickers":%s,"deck_stakes":%s},' ..
                '"jokers":[%s],"slot":%d,"profile_name":"%s","all_unlocked":%s}',
                num(cs, 'c_wins'), num(cs, 'c_losses'), num(cs, 'c_rounds'), num(cs, 'c_hands_played'),
                num(cs, 'c_dollars_earned'), num(cs, 'c_cards_played'), num(cs, 'c_cards_discarded'),
                num(cs, 'c_shop_dollars_spent'), num(cs, 'c_shop_rerolls'), num(cs, 'c_face_cards_played'),
                num(hs.hand, 'amt'), num(hs.furthest_ante, 'amt'), num(hs.furthest_round, 'amt'),
                num(hs.most_money, 'amt'), num(hs.win_streak, 'amt'),
                web_extra_rat(pr.discovered), web_extra_rat(pr.challenges), web_extra_rat(pr.joker_stickers), web_extra_rat(pr.deck_stakes),
                table.concat(jarr, ','),
                slot, web_extra_json_escape(tostring(prof.name or '')),
                tostring(prof.all_unlocked == true))
            love.system.openURL('web-balatro:lb-sync:' .. web_extra_urlencode(payload))
        end
    end)
    if not ok then print('[web] lb sync failed:', tostring(err)) end
    love.system.openURL('web-balatro:leaderboard:')
end

-- Save flush: notify the page whenever a save file is written/deleted (save_sync / server_sync use this to flush and sync)
for _, _name in ipairs({'write', 'append', 'remove'}) do
    local _fs_fn = love.filesystem[_name]
    love.filesystem[_name] = function(path, ...)
        local _ret, _err = _fs_fn(path, ...)
        if _ret then love.system.openURL('web-balatro:fs-dirty:' .. tostring(path)) end
        return _ret, _err
    end
end

-- Language bridge: notify the page when the in-game language changes so DOM popups follow
local web_extra_last_lang = nil
local function web_hook_lang_extra()
    if not (G and G.SETTINGS) then return end
    local cur = G.SETTINGS.language
    if cur and cur ~= web_extra_last_lang then
        -- only mark as seen when the bridge is live, so a missed notify is retried
        if web_bridge('lang', cur) then web_extra_last_lang = cur end
    end
end

for _, _h in ipairs({'keypressed', 'mousepressed', 'touchpressed'}) do
    local _orig = love.handlers[_h]
    love.handlers[_h] = function(...)
        web_hook_lang_extra()
        return _orig(...)
    end
end`;

function patchStateEvents(files) {
  files['functions/state_events.lua'] = replaceOnce(
    files['functions/state_events.lua'],
    '            if game_over then\n                G.STATE = G.STATES.GAME_OVER',
    '            if game_over or game_won then\n                web_submit_score(game_won == true)\n            end\n            if game_over then\n                G.STATE = G.STATES.GAME_OVER',
    'functions/state_events.lua',
  );
}

// Replace the main menu "Quit" button with "Leaderboard" and register G.FUNCS.web_leaderboard
function patchUiDefinitions(files) {
  let ui = files['functions/UI_definitions.lua'];

  if (!ui.includes('G.FUNCS.web_leaderboard')) {
    ui = replaceOnce(
      ui,
      "  local quit_func = 'quit'\n",
      "  local quit_func = 'quit'\n  G.FUNCS.web_leaderboard = G.FUNCS.web_leaderboard or function(e) web_leaderboard_open() end\n",
      'UI_definitions.lua (web_leaderboard func)',
    );
  }
  if (ui.includes("label = {'排行榜'}")) {
    ui = replaceOnce(
      ui,
      "label = {'排行榜'}",
      "label = {localize('b_web_leaderboard')}",
      'UI_definitions.lua (leaderboard label)',
    );
  } else {
    ui = replaceOnce(
      ui,
      "G.F_QUIT_BUTTON and UIBox_button{button = quit_func, colour = G.C.RED, minw = 2.65, minh = 1.35, label = {localize('b_quit_cap')}, scale = text_scale * 1.2, col = true} or nil,",
      "G.F_QUIT_BUTTON and UIBox_button{button = 'web_leaderboard', colour = G.C.RED, minw = 2.65, minh = 1.35, label = {localize('b_web_leaderboard')}, scale = text_scale * 1.2, col = true} or nil,",
      'UI_definitions.lua (leaderboard button)',
    );
  }
  files['functions/UI_definitions.lua'] = ui;
}

function injectLeaderboardLabel(src, label) {
  const miscPos = src.includes('    misc={\n') ? src.indexOf('    misc={\n') : src.indexOf('    misc={\r\n');
  if (miscPos < 0) throw new Error('misc table not found in localization file');
  for (const marker of ['    dictionary={\n', '    dictionary={\r\n']) {
    const at = src.indexOf(marker, miscPos);
    if (at >= 0) {
      const eol = marker.endsWith('\r\n') ? '\r\n' : '\n';
      const line = `            b_web_leaderboard="${label}",${eol}`;
      return src.slice(0, at + marker.length) + line + src.slice(at + marker.length);
    }
  }
  throw new Error('misc.dictionary not found in localization file');
}

// Inject the leaderboard button text into the language files bundled with base
function patchExistingLocalizations(files, zipEntries, readEntry) {
  for (const e of zipEntries) {
    const m = /^localization\/(.+)\.lua$/.exec(e.name);
    if (!m) continue;
    const label = LEADERBOARD_LABEL[m[1]] ?? 'LEADERBOARD';
    files[e.name] = injectLeaderboardLabel(readEntry(e).toString('utf8'), label);
  }
}

// ---------------------------------------------------------------------------
// Main flow
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.base) {
    console.log(USAGE);
    process.exit(args.help ? 0 : 1);
  }
  if (!existsSync(args.base)) throw new Error(`input file not found: ${args.base}`);

  const zipEntries = readZip(readFileSync(args.base));
  const baseNames = new Set(zipEntries.map((e) => e.name));
  const readText = (name) => {
    const entry = zipEntries.find((e) => e.name === name);
    return entry ? readEntry(entry).toString('utf8') : null;
  };

  // Validate base: must be a port with the web bridge and not yet patched by this project
  for (const required of ['web_patches.lua', 'functions/UI_definitions.lua', 'globals.lua']) {
    if (!baseNames.has(required)) {
      throw new Error(`base is missing ${required}: expected a ported game.love with the web_patches.lua web bridge, not a vanilla or already-patched package`);
    }
  }
  const baseWebPatches = readText('web_patches.lua');
  if (baseWebPatches.includes(PATCH_MARKER)) {
    throw new Error('base already appears to be patched by this project; use an unmodified ported game.love');
  }
  // web_patches.lua already ships score/progress reporting and flush hooks: add only the fields and language bridge;
  // clipboard/input bridge only (W0W53R/web-balatro): append this project's hooks and take over reporting calls
  const hasReporting = baseWebPatches.includes('web_submit_score');

  // 1) Read the Lua text to patch
  const PATCHED_TEXT = ['web_patches.lua', 'globals.lua', 'game.lua', 'functions/UI_definitions.lua', 'functions/button_callbacks.lua'];
  if (!hasReporting) PATCHED_TEXT.push('functions/state_events.lua');
  const files = {};
  for (const name of PATCHED_TEXT) {
    const entry = zipEntries.find((e) => e.name === name);
    if (!entry) throw new Error(`base is missing ${name}`);
    files[name] = readEntry(entry).toString('utf8');
  }

  // 2) Apply patches
  const applied = [];
  if (patchGlobals(files)) applied.push('hide video tab');

  patchUiDefinitions(files);
  applied.push('main-menu leaderboard entry');

  patchProfileEntry(files);
  applied.push('main-menu profile entry');

  patchGameLanguages(files);
  applied.push('15 languages + main-menu language switch');

  patchProfileUi(files);
  applied.push('P1/P2/P3 defaults, profile tabs, nickname input, unlock all');

  if (hasReporting) {
    patchWebPatches(files);
    applied.push('leaderboard/progress report fields, language bridge');
  } else {
    files['web_patches.lua'] = files['web_patches.lua'].replace(/\s*$/, '\n') + WEB_EXTRA_LUA + '\n';
    patchStateEvents(files);
    applied.push('leaderboard/progress reporting, save flush notification, language bridge');
  }

  patchExistingLocalizations(files, zipEntries, readEntry);
  applied.push('leaderboard button localization');

  // 3) Assemble entries: keep base order and metadata, reuse original compressed data for untouched entries
  const outEntries = [];
  let changed = 0;
  for (const e of zipEntries) {
    if (e.name.endsWith('/')) {
      outEntries.push(e);
      continue;
    }
    const replacement = files[e.name];
    if (replacement === undefined) {
      outEntries.push(e);
    } else {
      outEntries.push({ ...e, comp: null, data: Buffer.from(replacement, 'utf8') });
      changed++;
    }
  }

  // Optional extra language/font entries from a full reference game.love (appended in reference order)
  if (args.assets) {
    if (!existsSync(args.assets)) throw new Error(`assets file not found: ${args.assets}`);
    const assetEntries = readZip(readFileSync(args.assets));
    let added = 0;
    for (const e of assetEntries) {
      if (baseNames.has(e.name)) continue;
      if (!/^localization\/[^/]+\.lua$/.test(e.name) && !/^resources\/fonts\/NotoSans(TC|KR|JP)-Bold\.ttf$/.test(e.name)) continue;
      if (outEntries.some((o) => o.name === e.name)) continue;
      outEntries.push(e);
      added++;
    }
    applied.push(`${added} extra localization/font entries`);
  }

  // Verify: no base entries were lost
  const outNames = new Set(outEntries.map((e) => e.name));
  for (const n of baseNames) if (!outNames.has(n)) throw new Error(`output is missing entry: ${n}`);

  // 4) Write output
  const zipBuf = writeZip(outEntries);
  const hash = createHash('sha256').update(zipBuf).digest('hex');
  const short = hash.slice(0, 10);

  mkdirSync(path.dirname(args.out), { recursive: true });
  writeFileSync(args.out, zipBuf);

  let partSizes = '';
  if (args.split) {
    const half = Math.ceil(zipBuf.length / 2);
    writeFileSync(`${args.out}.part1`, zipBuf.subarray(0, half));
    writeFileSync(`${args.out}.part2`, zipBuf.subarray(half));
    partSizes = `, split ${half} + ${zipBuf.length - half}`;
  }

  let verNote = '';
  const isDefaultOut = path.resolve(args.out) === path.resolve(DEFAULT_OUT);
  if (isDefaultOut && existsSync(MAIN_JS)) {
    const mainJs = readFileSync(MAIN_JS, 'utf8');
    const re = /var GAME_VER = '[0-9a-f]{10}';/;
    if (re.test(mainJs)) {
      const updated = mainJs.replace(re, `var GAME_VER = '${short}';`);
      if (updated !== mainJs) {
        writeFileSync(MAIN_JS, updated);
        verNote = ' (updated GAME_VER in public/game/js/main.js)';
      } else {
        verNote = ' (GAME_VER unchanged)';
      }
    }
  }

  console.log(`base    ${args.base}  (web_patches.lua: ${hasReporting ? 'ships reporting/flush hooks' : 'clipboard/input bridge only, appending this project hooks'})`);
  console.log(`patches ${applied.join('; ') || '(none)'}`);
  console.log(`output  ${args.out}  ${zipBuf.length} bytes${partSizes}`);
  console.log(`entries ${outEntries.length} (${changed} changed)`);
  console.log(`sha256  ${hash}  GAME_VER=${short}${verNote}`);
}

main().catch((err) => {
  console.error(`build failed: ${err.message}`);
  process.exit(1);
});
