/* Round-trip image settings and inspect the exact chat image assembly path. */
(function () {
  "use strict";
  const format = "perchance-chat-image-config";
  const native = {portrait:"512x768", landscape:"768x512"};
  const enhancements = {
    none:["None", ""], hdr:["HDR", "HDR look, balanced highlights and shadows, vivid tonal range"],
    soft:["Soft focus", "soft focus, dreamy diffused light"], sharp:["Sharp detail", "crisp focus, clear fine detail"],
    bokeh:["Bokeh", "shallow depth of field, soft background bokeh"], glow:["Glow", "subtle glow, soft luminous highlights"],
    contrast:["Contrast", "high contrast, deep blacks"], vibrant:["Vibrant", "vibrant colors, rich saturation"],
    grain:["Film grain", "subtle film grain, analog texture"], detailed:["Intricate detail", "intricate detail, finely resolved textures"],
  };
  const threadKeys = ["imageSeed", "imageStyleId", "visualContextEnabled", "__autoImageEnabled", "__autoImageWho", "imageLock"];
  const charKeys = ["imagePromptPrefix", "imagePromptSuffix", "imagePromptSufNeg", "imagePromptTriggers", "imagePromptGuidance", "imagePromptOptions", "imageStyleId", "appearanceNotes"];
  const policyKeys = ["excludeUser","excludedCharacterIds","composition","povCharacterId","povPronouns","povShowBody","povKeepNude","soloImages","hideNameInImages","baseAppearanceLock","baseAppearanceCloseUp","anatomyGuard","anatomyRetry","poseReference","moodInImages","outfitLock","gradualUndress","characterLocks","characterBaseLooks","characterLookSets","characterActiveLook","characterLookEnabled"];
  const renderKeys = ["orientation","enhancement","upscale","removeBackground","guidanceScale"];
  const own = (o, k) => Object.hasOwn(o || {},k);
  const pick = (o, keys) => Object.fromEntries(keys.map(k => [k,o?.[k] ?? null]));
  const recordMap = new WeakMap(), originalImages = new WeakMap();
  // Default seed for all chats: mirrors the Persistent template's seed so chats
  // that never materialized it still generate with it. Per-chat seed wins.
  function validSeed(v){ return /^-?\d+$/.test(String(v ?? "")) && Number.isSafeInteger(+v) && +v>=-1 && +v<=4294967295 ? +v : null; }
  window.__waDefaultImageSeed = validSeed(localStorage.getItem("waDefaultImageSeed"));
  window.waSetDefaultImageSeed = function(v){
    const s=v==null||v===""?null:validSeed(v);
    window.__waDefaultImageSeed=s;
    try{ if(s==null) localStorage.removeItem("waDefaultImageSeed"); else localStorage.setItem("waDefaultImageSeed",String(s)); }catch(e){}
  };
  (async function seedDefaultInit(){ for(let i=0;i<60;i++){ try{ const all=await db.threads.toArray(); const tpl=all.find(t=>t.customData?.waPersistentTemplate); if(tpl){ window.waSetDefaultImageSeed(tpl.customData?.imageSeed ?? null); break; } }catch(e){} await new Promise(r=>setTimeout(r,500)); } })();
  function readInputs(i) { return pick(i, ["prompt","negativePrompt","seed","guidanceScale","resolution"]); }
  const orientationModes = ["auto","portrait-default","portrait","landscape"];
  const orientationLabels = {auto:"Auto", "portrait-default":"Portrait fallback", portrait:"Fixed portrait", landscape:"Fixed landscape"};
  function prefs(thread) {
    const p = thread.customData?.waImageRender || {};
    return {orientation:p.orientation==="square" ? "portrait-default" : orientationModes.includes(p.orientation) && p.orientation !== "auto" ? p.orientation : thread.customData?.autoImageOrientation === false ? "portrait-default" : "auto", enhancement:own(enhancements,p.enhancement) ? p.enhancement : "none", upscale:p.upscale === 2 ? 2 : 1, removeBackground:typeof p.removeBackground==="boolean" ? p.removeBackground : null, guidanceScale:Number.isInteger(p.guidanceScale) && p.guidanceScale>=1 && p.guidanceScale<=30 ? p.guidanceScale : null};
  }
  // Consume recognized tokens (including nested negative prompts) once and report competing sources.
  function tokenize(text, tokens, source) {
    const lead = /\(([a-z][\w-]*):::/gi;
    let result = "", offset = 0, m;
    while((m = lead.exec(text))) {
      let depth = 1, end = lead.lastIndex;
      for(; depth && end < text.length; end++) {
        if(text[end] === "(") depth++;
        else if(text[end] === ")") depth--;
      }
      if(depth) { lead.lastIndex = m.index + m[0].length; continue; }
      result += text.slice(offset,m.index);
      tokens.push({key:m[1].toLowerCase(), value:text.slice(lead.lastIndex,end-1).trim(), source});
      offset = lead.lastIndex = end;
    }
    return result + text.slice(offset);
  }
  function splitPrompt(text,source="caption") {
    const tokens=[];
    return {text:tokenize(String(text || ""),tokens,source),tokens};
  }
  // Only deduplicate identical terms, leaving explicit weights and grouped phrases alone.
  function combinePrompt(layers, negatives=false) {
    const seen=new Set(), chunks=[];
    for(const layer of layers) {
      let depth=0,start=0;
      const text=String(layer || "").trim();
      for(let i=0;i<=text.length;i++) {
        const c=text[i];
        if(c==="(" || c==="[" || c==="{") depth++;
        if(c===")" || c==="]" || c==="}") depth=Math.max(0,depth-1);
        if(i!==text.length && (c!=="," || depth || text[i-1]==="\\")) continue;
        const term=text.slice(start,i).trim();start=i+1;
        if(!term) continue;
        const key=term.toLowerCase().replace(/\s+/g," ");
        const dedupe=negatives || !/[()\[\]{}]/.test(term);
        if(dedupe && seen.has(key)) continue;
        if(dedupe) seen.add(key);
        chunks.push(term);
      }
    }
    return chunks.join(", ");
  }
  // PASS8: fit a prompt into a character budget by trimming the MIDDLE at a
  // sentence/comma boundary, keeping the head (caption + lead layers) and the
  // tail (locks/affixes positioned last for recency). Replaces blind
  // slice(0,max), which silently amputated the locked-appearance tail — the
  // part assembly deliberately puts last — whenever a prompt ran long.
  function fitMiddle(text, max) {
    text = String(text || ""); max = +max || 0;
    if (max <= 0) return "";
    if (text.length <= max) return text;
    if (max < 300) return text.slice(0, max);
    const headBudget = Math.floor(max * 0.62);
    let head = text.slice(0, headBudget);
    const hb = Math.max(head.lastIndexOf(". "), head.lastIndexOf(", "), head.lastIndexOf("\n"));
    if (hb > headBudget * 0.55) head = head.slice(0, hb + 1);
    const tailBudget = max - head.length - 2;
    if (tailBudget <= 40) return text.slice(0, max);
    let tail = text.slice(text.length - tailBudget);
    let cut = -1; const lim = Math.min(240, tail.length);
    for (let i = 0; i < lim; i++) {
      if (tail[i] === "\n") { cut = i + 1; break; }
      if (tail[i] === "." && tail[i + 1] === " ") { cut = i + 2; break; }
    }
    if (cut > 0) tail = tail.slice(cut);
    const out = head.trimEnd() + " " + tail.trim();
    return out.length <= max ? out : out.slice(0, max);
  }
  function resolve(prompt, thread, base={}, orientationHint=prompt) {
    const p = prefs(thread), tokens = [], warnings = [];
    let positive = tokenize(String(prompt || ""), tokens, "prompt");
    if(base.tokens) tokens.push(...base.tokens);
    const allowed = ["seed","guidancescale","resolution","negativeprompt","removebackground","width","height","style","savetitle","savedescription"];
    const ignored = [...new Set(tokens.filter(x=>!allowed.includes(x.key)).map(x=>x.key))];
    if(ignored.length) warnings.push("Unsupported options ignored: " + ignored.join(", ") + ". Sampler and steps are provider-controlled.");
    const take = (k, fallback, validate=()=>true) => {
      const list=tokens.filter(x=>x.key===k);
      if(new Set(list.filter(item=>validate(item.value)).map(item=>item.value)).size>1) warnings.push("Conflicting " + k + " values; the last valid value wins.");
      for(const item of list.slice().reverse()) {
        if(validate(item.value)) return item.value;
        warnings.push("Invalid " + k + " token ignored: " + item.value.slice(0,50));
      }
      return fallback;
    };
    const explicit = String(take("resolution",base.resolution || "",v=>/^\d+x\d+$/i.test(v)));
    const pair = explicit.match(/^(\d+)x(\d+)$/i);
    let shape = p.orientation;
    const fixed = shape === "portrait" || shape === "landscape";
    if(fixed && pair && native[shape] !== explicit) warnings.push("Fixed chat orientation overrides the requested resolution.");
    if(!fixed) {
      if(pair && +pair[1] === +pair[2]) shape = "portrait"; // square sizes are not offered; equal dimensions fall back to portrait
      else if(pair && +pair[1] !== +pair[2]) shape = +pair[1] > +pair[2] ? "landscape" : "portrait";
      else if(/\b(square|1:1)\b/i.test(String(orientationHint))) shape = "portrait";
      else if(/\b(landscape|wide[ -]?angle|wide shot|horizontal framing|horizontal|panorama)\b/i.test(String(orientationHint))) shape = "landscape";
      else if(/\b(portrait orientation|vertical orientation|vertical shot|tall orientation|selfie)\b/i.test(String(orientationHint)) || /(?:^|[^\-\w])portrait\b/i.test(String(orientationHint)) || shape === "portrait-default") shape = "portrait";
      else shape = "portrait"; // Auto fallback: portrait (no coin flip)
    }
    const validResolutions=["512x768","768x512"];
    const resolution = (!fixed && pair && validResolutions.includes(explicit.toLowerCase())) ? explicit.toLowerCase() : native[shape];
    if(explicit && explicit !== resolution) warnings.push(`${explicit} normalized to the supported ${resolution} ${shape} size.`);
    const integer = (min,max) => x => /^-?\d+$/.test(String(x)) && Number.isSafeInteger(+x) && +x>=min && +x<=max;
    const seedOk=integer(-1,4294967295), guidanceOk=integer(1,30);
    const tokenSeed=take("seed",seedOk(base.seed) ? base.seed : -1,seedOk);
    const ownSeed=thread.customData?.imageSeed;
    const hasTokenSeed=tokens.some(x=>x.key==="seed");
    const defaultSeed=thread.customData?.waIndividualChat ? null : window.__waDefaultImageSeed;
    if(ownSeed!=null && seedOk(ownSeed) && (hasTokenSeed || seedOk(base.seed)) && +ownSeed !== +tokenSeed) warnings.push("Chat seed overrides the requested seed.");
    const seed=seedOk(ownSeed) ? +ownSeed : (hasTokenSeed || seedOk(base.seed)) ? +tokenSeed : seedOk(defaultSeed) ? +defaultSeed : +tokenSeed;
    const guidanceScale=+take("guidancescale",guidanceOk(base.guidanceScale) ? base.guidanceScale : 7,guidanceOk);
    const negativePrompt=combinePrompt([base.negativePrompt, ...tokens.filter(x=>x.key==="negativeprompt").map(x=>x.value)], true);
    const enhancementText=enhancements[p.enhancement][1];
    positive=combinePrompt([enhancementText,positive]);
    if(positive.length>4000) warnings.push("Prompt shortened to 4,000 characters (middle trimmed; start and locked tail kept).");
    const backgroundToken=take("removebackground", undefined, v=>/^(true|false)$/i.test(v));
    const backgroundDefault=backgroundToken!=null ? backgroundToken.toLowerCase()==="true" : base.removeBackground===true;
    const savedBackground=thread.customData?.waImageRender?.removeBackground;
    const removeBackground=typeof savedBackground==="boolean" ? savedBackground : backgroundDefault;
    if(typeof savedBackground==="boolean" && (backgroundToken!=null || typeof base.removeBackground==="boolean") && savedBackground!==backgroundDefault) warnings.push("Chat background setting overrides the requested background option.");
    const chatGuidance=thread.customData?.waImageRender?.guidanceScale;
    if(guidanceOk(chatGuidance) && chatGuidance!=guidanceScale && (tokens.some(x=>x.key==="guidancescale") || guidanceOk(base.guidanceScale))) warnings.push("Chat guidance overrides the requested guidance.");
    const options={prompt:fitMiddle(positive,4000),negativePrompt,seed:seed===0?"0":seed,guidanceScale:guidanceOk(chatGuidance)?+chatGuidance:guidanceScale,resolution,removeBackground};
    for(const [l,k] of [["savetitle","saveTitle"],["savedescription","saveDescription"],["width","width"],["height","height"],["style","style"]]) {
      const val=take(l,undefined); if(val!==undefined) options[k]=val;
    }
    const [w,h]=resolution.split("x").map(Number);
    return {options, enhancement:p.enhancement, enhancementText, upscale:p.upscale, nativeSize:[w,h], outputSize:[w*p.upscale,h*p.upscale], tokens, warnings};
  }
  function upscale(canvas, factor) {
    if(factor !== 2) return canvas;
    const out=document.createElement("canvas"); out.width=canvas.width*2; out.height=canvas.height*2;
    const ctx=out.getContext("2d"); ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality="high"; ctx.drawImage(canvas,0,0,out.width,out.height);
    return out;
  }
  function record(container, _threadId, request, originalImage) {
    recordMap.set(container,request);
    if(originalImage) originalImages.set(container,originalImage);
  }
  const forImage=container=>recordMap.get(container) || null;
  const roster=async thread=>{
    const main=await db.characters.get(thread.characterId);
    const others=await window.aht.rosterCharacters(thread);
    if(!main) throw new Error("This chat has no main character.");
    const sourceId=thread.customData?.waPersistentTemplate ? thread.customData.waPersistentSourceCharId : null;
    return [main,...others.filter(c=>c?.id>=0&&c.id!==main.id&&c.id!==sourceId)];
  };
  function triggerLines(value) { return String(value ?? "").split(/\r?\n/).map(s=>s.trim()).filter(Boolean); }
  function labelKey(value) { return String(value ?? "").replace(/[\s:]+/g," ").trim().toLowerCase(); }
  function isIdentityTrigger(line,names) { return names.has(labelKey(line.split(":",1)[0])); }
  function localTriggers(c,names) {
    const place=String(c.scene?.background ?? "").replace(/\s+/g," ").trim();
    const seeded=new Set(Array.isArray(c.customData?.waSeededImageTriggers) ? c.customData.waSeededImageTriggers : []);
    if(place && place.length<=200 && !/^https?:\/\//i.test(place)) seeded.add(place+": "+place);
    return triggerLines(c.imagePromptTriggers).filter(line=>seeded.has(line)||isIdentityTrigger(line,names));
  }
  function castNames(thread,cast) {
    return new Set([...cast.map(c=>c.name),thread.userCharacter?.name,cast[0]?.userCharacter?.name,thread.systemCharacter?.name].map(labelKey).filter(Boolean));
  }
  async function snapshot(threadId) {
    const thread=await db.threads.get(threadId);
    if(!thread) throw new Error("Open the chat or Persistent settings first.");
    const cast=await roster(thread), names=castNames(thread,cast), cd=thread.customData || {};
    const chat=pick(cd,threadKeys);
    chat.visualContextEnabled=cd.visualContextEnabled!==false;
    chat.__autoImageEnabled=window.autoImageSettings.enabled(thread);
    chat.__autoImageWho=window.autoImageSettings.who(thread);
    // Export the seed actually used: this chat's seed, else the default
    // (persistent-template) seed that resolve() falls back to.
    const ownSeed=validSeed(cd.imageSeed);
    chat.imageSeed=ownSeed!=null ? ownSeed : (cd.waIndividualChat ? null : validSeed(window.__waDefaultImageSeed));
    // Appearance notes for you/narrator live on the thread (customData.imageLock map).
    chat.imageLock=null; // you/narrator appearance notes are descriptions: never exported
    const policy=pick(window.imgTools.getStoredPolicyRaw(thread),policyKeys);
    if(cd.waPersistentTemplate && cd.waPersistentSourceCharId!=null) {
      const map=id=>id===cd.waPersistentSourceCharId ? cast[0].id : id;
      if(policy.excludedCharacterIds) policy.excludedCharacterIds=[...new Set(policy.excludedCharacterIds.map(map))];
      if(policy.povCharacterId!=null) policy.povCharacterId=map(policy.povCharacterId);
    }
    const ids=new Set([-1,-2,...cast.map(c=>c.id)]);
    if(policy.excludedCharacterIds) policy.excludedCharacterIds=policy.excludedCharacterIds.filter(id=>ids.has(id));
    if(policy.povCharacterId!=null&&!ids.has(policy.povCharacterId)) {policy.composition="standard";policy.povCharacterId=null;}
    // Character descriptions/looks are NOT exported: templates carry
    // generation settings only, never a character's appearance text.
    for(const key of ["characterLocks","characterBaseLooks","characterLookSets","characterActiveLook","characterLookEnabled"]) policy[key]=null;
    return {format,version:2,settings:{render:prefs(thread),chat,policy,characters:cast.map((c,i)=>{
      const prompt=pick(c,charKeys), local=new Set(localTriggers(c,names));
      prompt.imagePromptTriggers=triggerLines(c.imagePromptTriggers).filter(line=>!local.has(line)).join("\n") || null;
      prompt.appearanceNotes=null; // per-character appearance description: never exported
      let pcd=c.customData; if(typeof pcd==="string"){ try{ pcd=JSON.parse(pcd); }catch(e){ pcd=null; } }
      const imgSet=pcd&&typeof pcd==="object"&&pcd.waImageSettings&&typeof pcd.waImageSettings==="object"&&Object.keys(pcd.waImageSettings).length ? structuredClone(pcd.waImageSettings) : null;
      return {id:c.id,role:i===0?"main":"cast",...(i ? {name:c.name} : {}),...(imgSet ? {imageSettings:imgSet} : {}),prompt};
    })},
    help:templateHelp()};
  }
  function templateHelp() { return {editing:"Edit settings, then import this JSON in Images. null resets a field; removing a key leaves it unchanged — but a file with missing values, unknown fields or invalid values is rejected with the reasons listed and nothing is applied, so fix the file and import it again. The main entry maps to the destination main character; cast entries use names. Character descriptions and character-name triggers stay with their characters.",
      orientation:orientationModes,enhancement:Object.keys(enhancements),upscale:[1,2],guidanceScale:"1–30 or null to follow the prompt",imageSeed:"the effective seed (this chat’s seed, else the default seed); 0–4294967295, -1 or null for prompt/random",imageStyleId:[null,...Object.keys(window.imgTools.STYLE_BY_ID)],legacyPresets:Object.keys(window.waLegacyImageStyles || {}),composition:["standard","firstPerson"],subjects:"Use character IDs listed in characters, or -1 for yourself. To use the main character’s viewpoint, set povCharacterId to the main entry’s id.",looks:"Character looks/descriptions are NOT included in templates: the character* maps are exported as null and ignored on import (old files containing them are stripped too), so a template can never overwrite another character's appearance.",imageSettings:"Optional per-character overrides for group chats: render, imageSeed, policy (outfit lock, gradual undress, mood, base lock/close-up, anatomy guard/retry, pose reference, composition/POV, user exclusion, solo pictures) and chat (chat style, visual context, auto-image on/off/who, auto orientation) — only present when that character has its own; absent means that character follows the chat. Null sub-values remove that character's override.",appearanceNotes:"Not included: appearanceNotes and chat.imageLock are exported as null and ignored on import — templates carry generation settings only, never character descriptions."}; }
  const object = v=>v && typeof v==="object" && !Array.isArray(v);
  const isText=(v,max=16000)=>typeof v==="string"&&v.length<=max;
  const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
  const bool=v=>typeof v==="boolean";
  const enumOf=(...choices)=>v=>choices.includes(v);
  const validators={
    orientation:enumOf(...orientationModes,"square"), enhancement:v=>own(enhancements,v), upscale:enumOf(1,2), removeBackground:bool, guidanceScale:v=>int(v,1,30),
    imageSeed:v=>int(v,-1,4294967295), imageStyleId:v=>v===""||own(window.imgTools.STYLE_BY_ID,v), autoImageOrientation:bool, visualContextEnabled:bool,
    __autoImageEnabled:bool,__autoImageWho:v=>object(v)&&Object.entries(v).every(([k,x])=>["main","user","narrator","others"].includes(k)&&bool(x)),
    excludeUser:bool, excludedCharacterIds:v=>Array.isArray(v)&&v.length<=128&&v.every(x=>int(x,-2,Number.MAX_SAFE_INTEGER)),
    composition:enumOf("standard","firstPerson"),povCharacterId:v=>int(v,-2,Number.MAX_SAFE_INTEGER),povPronouns:enumOf("","he","she"),povShowBody:bool,povKeepNude:bool,soloImages:bool,hideNameInImages:bool,baseAppearanceLock:bool, baseAppearanceCloseUp:bool, anatomyGuard:bool, anatomyRetry:bool, poseReference:bool, moodInImages:bool, outfitLock:bool, gradualUndress:bool,
    characterLocks:v=>object(v)&&Object.keys(v).length<=512&&Object.entries(v).every(([k,x])=>/^-?\d+$/.test(k)&&typeof x==="string"&&x.length<=500),
    characterBaseLooks:v=>object(v)&&Object.keys(v).length<=512&&Object.entries(v).every(([k,x])=>/^-?\d+$/.test(k)&&typeof x==="string"&&x.length<=500),
    characterLookSets:v=>object(v)&&Object.keys(v).length<=512&&Object.entries(v).every(([k,x])=>/^-?\d+$/.test(k)&&Array.isArray(x)&&x.length<=40&&x.every(s=>object(s)&&typeof s.n==="string"&&s.n.length<=40&&typeof s.t==="string"&&s.t.length<=500)),
    characterActiveLook:v=>object(v)&&Object.keys(v).length<=512&&Object.entries(v).every(([k,x])=>/^-?\d+$/.test(k)&&int(x,0,1000000)),
    characterLookEnabled:v=>object(v)&&Object.keys(v).length<=512&&Object.entries(v).every(([k,x])=>/^-?\d+$/.test(k)&&typeof x==="boolean"),
    appearanceNotes:v=>typeof v==="string"&&v.length<=50000,
    imageLock:v=>object(v)&&Object.keys(v).length<=16&&Object.entries(v).every(([k,x])=>k.length<=8&&typeof x==="string"&&x.length<=50000),
  };
  function fields(raw, keys,label) {
    if(raw===undefined) return {};
    if(!object(raw)) throw new Error(label+" must be an object.");
    const out={};
    for(const [k,v] of Object.entries(raw)) {
      if(!keys.includes(k)) throw new Error("Unknown field: "+label+"."+k);
      if(v!==null && !(validators[k] || (x=>isText(x,200000)))(v)) throw new Error("Invalid value for "+label+"."+k);
      out[k]=v;
    }
    return out;
  }
  // Full import validation: collect EVERY problem with a hand-edited
  // template file (wrong types/ranges, unknown fields/sections, missing
  // values) so the import can be refused before anything is applied and
  // the user sees exactly what to fix in the file. Exported files always
  // pass: every section and key is present (null = reset/unset). Legacy
  // v1 files are validated leniently (present values only).
  const EXPECTED={
    orientation:()=>"one of: "+orientationModes.join(", "),
    enhancement:()=>"one of: "+Object.keys(enhancements).join(", "),
    upscale:()=>"1 or 2", removeBackground:()=>"true or false", guidanceScale:()=>"a whole number from 1 to 30, or null",
    imageSeed:()=>"-1 (random) or a whole number from 0 to 4294967295, or null",
    imageStyleId:()=>'a style ID offered by the app, "" or null',
    visualContextEnabled:()=>"true or false", __autoImageEnabled:()=>"true or false",
    __autoImageWho:()=>'an object like {"main":true,"user":true,"narrator":true,"others":true}',
    imageLock:()=>"an object mapping short keys (u, n) to notes text",
    excludeUser:()=>"true or false", excludedCharacterIds:()=>'an array of character IDs from "characters" (or -1 for yourself)',
    composition:()=>'"standard" or "firstPerson"',
    povCharacterId:()=>'a character ID from "characters", -1 for yourself, or null',
    povPronouns:()=>'"" (auto), "he" or "she"', povShowBody:()=>"true or false", povKeepNude:()=>"true or false",
    baseAppearanceLock:()=>"true or false", baseAppearanceCloseUp:()=>"true or false", anatomyGuard:()=>"true or false", anatomyRetry:()=>"true or false", poseReference:()=>"true or false", moodInImages:()=>"true or false", outfitLock:()=>"true or false", gradualUndress:()=>"true or false",
    characterLocks:()=>"an object mapping character IDs to look text (max 500 characters each)",
    characterBaseLooks:()=>"an object mapping character IDs to base-look text (max 500 characters each)",
    characterLookSets:()=>'an object mapping character IDs to arrays of {"n": name, "t": text} looks (max 40 per character)',
    characterActiveLook:()=>"an object mapping character IDs to a look index (whole number)",
    characterLookEnabled:()=>"an object mapping character IDs to true/false",
    appearanceNotes:()=>"notes text (max 50000 characters) or null"
  };
  // Per-character template files (exported from a character's image
  // editor) import at the top-level Import too: convert to a v1 chat
  // template carrying only that character's prompt as the main entry
  // (scoped imports aim it at the scoped character; unscoped at the
  // thread's main character). Thread sections stay untouched. The
  // character's saved look (if any) rides along as policy look maps
  // keyed to the entry id, so looks import here too instead of being
  // stripped by the legacy-v1 rules.
  function normalizeTemplateFile(file) {
    if(!object(file)||file.format!=="waifapp-character-image-template"||!object(file.character)||!object(file.character.prompt)) return file;
    const settings={characters:[{id:0,role:"main",prompt:file.character.prompt,...(object(file.character.imageSettings)?{imageSettings:file.character.imageSettings}:{})}]};
    return {format,version:1,_charFmt:true,settings};
  }
  function validateCharacterImageSettings(value) {
    const errors = [];
    const tag = "imageSettings";
    if (!object(value)) return [`"${tag}" must be an object or null.`];
    const allowed = ["render", "imageSeed", "policy", "chat"];
    for (const k of Object.keys(value)) if (!allowed.includes(k)) errors.push(`Unknown field "${tag}.${k}".`);
    const check = (path, v, key) => {
      if (v === undefined || v === null) return;
      const valid = validators[key] || (x => isText(x, 200000));
      if (!valid(v)) errors.push(`"${tag}.${path}" has an invalid value for ${key}.`);
    };
    if (own(value, "imageSeed") && value.imageSeed !== null) check("imageSeed", value.imageSeed, "imageSeed");
    if (own(value, "render") && value.render !== null) {
      const r = value.render;
      if (!object(r)) errors.push(`"${tag}.render" must be an object or null.`);
      else {
        for (const k of Object.keys(r)) if (!renderKeys.includes(k)) errors.push(`Unknown field "${tag}.render.${k}".`);
        for (const k of renderKeys) if (own(r, k) && r[k] !== null) check(`render.${k}`, r[k], k);
      }
    }
    if (own(value, "policy") && value.policy !== null) {
      const p = value.policy;
      const keys = ["excludeUser", "excludedCharacterIds", "composition", "povCharacterId", "povCharacterName", "povPronouns", "povShowBody", "povKeepNude", "baseAppearanceLock", "baseAppearanceCloseUp", "anatomyGuard", "anatomyRetry", "poseReference", "moodInImages", "outfitLock", "gradualUndress"];
      if (!object(p)) errors.push(`"${tag}.policy" must be an object or null.`);
      else {
        for (const k of Object.keys(p)) if (!keys.includes(k)) errors.push(`Unknown field "${tag}.policy.${k}".`);
        for (const k of keys) if (own(p, k) && p[k] !== null && k !== "povCharacterName") check(`policy.${k}`, p[k], k);
        if (own(p, "povCharacterName") && p.povCharacterName !== null && !isText(p.povCharacterName, 40)) errors.push(`"${tag}.policy.povCharacterName" must be text (max 40 characters) or null.`);
      }
    }
    if (own(value, "chat") && value.chat !== null) {
      const c = value.chat;
      const keys = ["imageStyleId", "visualContextEnabled", "__autoImageEnabled", "__autoImageWho", "autoImageOrientation"];
      if (!object(c)) errors.push(`"${tag}.chat" must be an object or null.`);
      else {
        for (const k of Object.keys(c)) if (!keys.includes(k)) errors.push(`Unknown field "${tag}.chat.${k}".`);
        for (const k of keys) if (own(c, k) && c[k] !== null) check(`chat.${k}`, c[k], k);
      }
    }
    return errors;
  }
  function mergeCharacterImageSettings(existing, patch) {
    const out = object(existing) ? structuredClone(existing) : {};
    if (!object(patch)) return out;
    for (const key of ["render", "policy", "chat"]) {
      if (!own(patch, key)) continue;
      if (patch[key] === null) { delete out[key]; continue; }
      if (!object(patch[key])) continue; // validation reports malformed sections before this helper is used
      const section = object(out[key]) ? { ...out[key] } : {};
      for (const [k, v] of Object.entries(patch[key])) { if (v === null) delete section[k]; else section[k] = structuredClone(v); }
      if (Object.keys(section).length) out[key] = section; else delete out[key];
    }
    if (own(patch, "imageSeed")) { if (patch.imageSeed === null) delete out.imageSeed; else out.imageSeed = patch.imageSeed; }
    return out;
  }

  function validateFile(file) {
    file=normalizeTemplateFile(file);
    const errors=[];
    const shown=v=>{ try{ const s=JSON.stringify(v); return s===undefined?"undefined":s.length>60?s.slice(0,57)+"…":s; }catch(e){ return String(v); } };
    if(!object(file)) return ["The file must contain a JSON object."];
    if(file.format!==format) errors.push(`"format" must be "${format}" (got ${shown(file.format)}). This file may be a different kind of template.`);
    if(![1,2].includes(file.version)) errors.push(`"version" must be 1 or 2 (got ${shown(file.version)}).`);
    if(!object(file.settings)) { errors.push('"settings" is missing or is not an object — export a fresh template from Images and edit that file.'); return errors; }
    const old=file.version===1, s=file.settings;
    for(const k of Object.keys(s)) if(!["render","chat","policy","characters"].includes(k)) errors.push(`Unknown section "settings.${k}".`);
    const checkVal=(label,v,key)=>{
      if(v===undefined||v===null) return;
      const ok=validators[key]||(x=>isText(x,200000));
      if(!ok(v)) errors.push(`"settings.${label}" must be ${(EXPECTED[key]||(()=>"a text value"))()} (got ${shown(v)}).`);
    };
    const section=(name,keys,extraAllowed=[])=>{
      const sec=s[name];
      if(sec===undefined){ if(!old) errors.push(`"settings.${name}" is missing. Export a fresh template and edit that file.`); return {}; }
      if(!object(sec)){ errors.push(`"settings.${name}" must be an object (got ${shown(sec)}).`); return null; }
      for(const k of Object.keys(sec)) if(!keys.includes(k)&&!extraAllowed.includes(k)) errors.push(`Unknown field "settings.${name}.${k}".`);
      if(!old) for(const k of keys) if(!own(sec,k)) errors.push(`Missing value "settings.${name}.${k}" — add it back (null is fine if you do not want to change it).`);
      return sec;
    };
    const render=section("render",renderKeys);
    if(render) for(const k of renderKeys) checkVal("render."+k,render[k],k);
    const chat=section("chat",threadKeys,old?["autoImageOrientation"]:[]);
    if(chat) {
      for(const k of threadKeys) checkVal("chat."+k,chat[k],k);
      const who=chat.__autoImageWho;
      if(who!=null) {
        if(!object(who)) errors.push(`"settings.chat.__autoImageWho" must be ${EXPECTED.__autoImageWho()} (got ${shown(who)}).`);
        else {
          for(const k of Object.keys(who)) if(!["main","user","narrator","others"].includes(k)) errors.push(`Unknown field "settings.chat.__autoImageWho.${k}".`);
          for(const k of ["main","user","narrator","others"]) {
            if(!own(who,k)) errors.push(`Missing value "settings.chat.__autoImageWho.${k}".`);
            else if(typeof who[k]!=="boolean") errors.push(`"settings.chat.__autoImageWho.${k}" must be true or false (got ${shown(who[k])}).`);
          }
        }
      }
      if(old&&own(chat,"autoImageOrientation")&&chat.autoImageOrientation!==null&&typeof chat.autoImageOrientation!=="boolean") errors.push(`"settings.chat.autoImageOrientation" must be true or false (got ${shown(chat.autoImageOrientation)}).`);
    }
    const policy=section("policy",policyKeys);
    if(policy) for(const k of policyKeys) checkVal("policy."+k,policy[k],k);
    const chars=s.characters;
    if(chars===undefined){ if(!old) errors.push('"settings.characters" is missing. Export a fresh template and edit that file.'); }
    else if(!Array.isArray(chars)) errors.push(`"settings.characters" must be an array (got ${shown(chars)}).`);
    else {
      if(chars.length>128) errors.push(`"settings.characters" has ${chars.length} entries (maximum 128).`);
      const seenIds=new Set(); let mains=0;
      chars.forEach((c,i)=>{
        const tag=`settings.characters[${i}]`;
        if(!object(c)){ errors.push(`"${tag}" must be an object.`); return; }
        if(!int(c.id,0,Number.MAX_SAFE_INTEGER)) errors.push(`"${tag}.id" must be a non-negative whole number (got ${shown(c.id)}).`);
        else if(seenIds.has(c.id)) errors.push(`Duplicate character ID ${c.id} in "settings.characters".`);
        else seenIds.add(c.id);
        if(!["main","cast"].includes(c.role)) errors.push(`"${tag}.role" must be "main" or "cast" (got ${shown(c.role)}).`);
        if(c.role==="main") mains++;
        if(c.role==="cast"&&!isText(c.name,250)) errors.push(`"${tag}.name" is required for cast entries (text up to 250 characters).`);
        if(own(c,"name")&&c.name!=null&&!isText(c.name,250)) errors.push(`"${tag}.name" must be text up to 250 characters (got ${shown(c.name)}).`);
        if(!old) for(const k of Object.keys(c)) if(!["id","role","name","prompt","imageSettings"].includes(k)) errors.push(`Unknown field "${tag}.${k}".`);
        const p=c.prompt;
        if(p===undefined){ if(!old) errors.push(`"${tag}.prompt" is missing.`); return; }
        if(!object(p)){ errors.push(`"${tag}.prompt" must be an object.`); return; }
        for(const k of Object.keys(p)) if(!charKeys.includes(k)) errors.push(`Unknown field "${tag}.prompt.${k}".`);
        if(!old) for(const k of charKeys) if(!own(p,k)) errors.push(`Missing value "${tag}.prompt.${k}" — add it back (null is fine).`);
        for(const k of charKeys) if(own(p,k)) checkVal(`characters[${i}].prompt.${k}`,p[k],k);
        if(own(c,"imageSettings") && c.imageSettings!==null){
          const is=c.imageSettings;
          if(!object(is)) errors.push(`"${tag}.imageSettings" must be an object or null.`);
          else {
            for(const k of Object.keys(is)) if(!["render","imageSeed","policy","chat"].includes(k)) errors.push(`Unknown field "${tag}.imageSettings.${k}".`);
            if(own(is,"imageSeed")) checkVal(`characters[${i}].imageSettings.imageSeed`,is.imageSeed,"imageSeed");
            if(is.render!=null){
              if(!object(is.render)) errors.push(`"${tag}.imageSettings.render" must be an object or null.`);
              else { for(const k of Object.keys(is.render)) if(!renderKeys.includes(k)) errors.push(`Unknown field "${tag}.imageSettings.render.${k}".`); for(const k of renderKeys) if(own(is.render,k)) checkVal(`characters[${i}].imageSettings.render.${k}`,is.render[k],k); }
            }
            if(is.policy!=null){
              if(!object(is.policy)) errors.push(`"${tag}.imageSettings.policy" must be an object or null.`);
              else { const pk=["excludeUser","excludedCharacterIds","composition","povCharacterId","povCharacterName","povPronouns","povShowBody","povKeepNude","soloImages","hideNameInImages","baseAppearanceLock","baseAppearanceCloseUp","anatomyGuard","anatomyRetry","poseReference","moodInImages","outfitLock","gradualUndress"]; for(const k of Object.keys(is.policy)) if(!pk.includes(k)) errors.push(`Unknown field "${tag}.imageSettings.policy.${k}".`); for(const k of pk) if(own(is.policy,k)&&is.policy[k]!==null&&k!=="povCharacterName") checkVal(`characters[${i}].imageSettings.policy.${k}`,is.policy[k],k); if(own(is.policy,"povCharacterName")&&is.policy.povCharacterName!==null&&!isText(is.policy.povCharacterName,40)) errors.push(`"${tag}.imageSettings.policy.povCharacterName" must be text (max 40 characters) or null.`); }
            }
            if(is.chat!=null){
              if(!object(is.chat)) errors.push(`"${tag}.imageSettings.chat" must be an object or null.`);
              else { const ck=["imageStyleId","visualContextEnabled","__autoImageEnabled","__autoImageWho","autoImageOrientation"]; for(const k of Object.keys(is.chat)) if(!ck.includes(k)) errors.push(`Unknown field "${tag}.imageSettings.chat.${k}".`); for(const k of ck) if(own(is.chat,k)&&is.chat[k]!==null) checkVal(`characters[${i}].imageSettings.chat.${k}`,is.chat[k],k); }
            }
          }
        }
      });
      if(mains>1) errors.push(`"settings.characters" has ${mains} "main" entries — there must be at most one.`);
    }
    return errors;
  }
  function rejectionMessage(errors) {
    const list=errors.slice(0,12);
    return "Template file not accepted — nothing was applied:\n• "+list.join("\n• ")+(errors.length>12?`\n• …and ${errors.length-12} more problem(s).`:"")+"\nFix the file and import it again.";
  }
  function merge(dest,patch) {
    for(const [k,v] of Object.entries(patch)) { if(v===null) delete dest[k]; else dest[k]=v; }
    return dest;
  }
  const scopedIdOf=v=>typeof v==="function"?v():v;
  async function prepare(threadId,file,opts={}) {
    file=normalizeTemplateFile(file);
    if(!object(file)||file.format!==format||![1,2].includes(file.version)||!object(file.settings)) throw new Error("Choose a valid chat image template JSON file.");
    const settings=file.settings, old=file.version===1, fromCharFmt=!!file._charFmt;
    if(Object.keys(settings).some(k=>!["render","chat","policy","characters"].includes(k))) throw new Error("Unknown settings section.");
    let thread=threadId!=null ? await db.threads.get(threadId) : undefined;
    // Character-only import: a character's own Images page (opened from
    // the Characters window) may have no chat for that character — either
    // no thread id at all, or an unrelated active thread whose roster
    // doesn't include them. The scoped character then becomes the sole
    // cast member and only their prompt/looks are applied; chat-wide
    // sections are skipped instead of landing on the wrong chat.
    let charOnly=false;
    const scopedId=opts?scopedIdOf(opts.scopedCharacterId):null;
    if(!thread && scopedId!=null){
      const extChar0=await db.characters.get(scopedId);
      if(!extChar0) throw new Error("That character no longer exists.");
      thread={id:null,characterId:extChar0.id,customData:{}};
      charOnly=true;
    }
    if(!thread) throw new Error("The selected chat no longer exists.");
    let cast=charOnly?[await db.characters.get(scopedId)] : await roster(thread);
    if(!charOnly && scopedId!=null && !cast.some(x=>x.id===scopedId)){
      const extChar=await db.characters.get(scopedId);
      if(!extChar) throw new Error("That character no longer exists.");
      cast=[extChar]; charOnly=true;
    }
    const names=castNames(thread,cast), cd=thread.customData ||= {}, map=new Map([[-1,-1],[-2,-2]]), skipped=[];
    const render=fields(settings.render,renderKeys,"render");
    // Old full backups can restore image settings, but not identity, scene, or look records.
    const without=(value,keys)=>object(value)?Object.fromEntries(Object.entries(value).filter(([k])=>!keys.includes(k))):value;
    const chat=fields(old?without(settings.chat,["imageLock","sceneState","sceneStateV2"]):settings.chat,old?[...threadKeys,"autoImageOrientation"]:threadKeys,"chat");
    delete chat.imageLock; // appearance notes never travel in templates (old files included)
    if(own(chat,"autoImageOrientation") || own(render,"orientation")) {
      if(old && !render.orientation) {
        const legacy=own(chat,"autoImageOrientation")?chat.autoImageOrientation:cd.autoImageOrientation;
        render.orientation=legacy===false?"portrait-default":"auto";
      }
      delete chat.autoImageOrientation;
      delete cd.autoImageOrientation;
    }
    const policy=fields(old&&!fromCharFmt?without(settings.policy,["povCharacterName","characterLocks","characterLookSets","characterActiveLook","characterBaseLooks","characterLookEnabled"]):settings.policy,policyKeys,"policy");
    for(const k of ["characterLocks","characterBaseLooks","characterLookSets","characterActiveLook","characterLookEnabled"]) delete policy[k]; // character descriptions/looks stay with their character
    const incoming=settings.characters ?? [];
    if(!Array.isArray(incoming)||incoming.length>128) throw new Error("Invalid characters list.");
    const updates=[], used=new Set(), sourceIds=new Set(), sourceNames=new Set(names);
    // Scoped per-character import (group chat, one character's Images page):
    // a cast entry explicitly for the scoped character targets them first;
    // otherwise the file's main entry targets the scoped character instead
    // of the thread's main, so a solo template updates THIS character.
    const scopedChar=opts && scopedIdOf(opts.scopedCharacterId)!=null ? cast.find(x=>x.id===scopedIdOf(opts.scopedCharacterId)) || null : null;
    const entries=[];
    for(const c of incoming) {
      if(!object(c)||!int(c.id,0,Number.MAX_SAFE_INTEGER)||!["main","cast"].includes(c.role)||(c.role==="cast"&&!isText(c.name,250))||(own(c,"name")&&!isText(c.name,250))) throw new Error("Invalid character mapping.");
      if(!old&&Object.keys(c).some(k=>!["id","role","name","prompt","imageSettings"].includes(k))) throw new Error("A character entry can contain only its mapping and image prompt settings.");
      if(sourceIds.has(c.id)) throw new Error("Duplicate character ID in configuration.");
      sourceIds.add(c.id);
      if(c.name) sourceNames.add(labelKey(c.name));
      const prompt=fields(c.prompt,charKeys,"character prompt"); delete prompt.appearanceNotes; // descriptions never travel
      let imgSettings=null;
      if(object(c.imageSettings)){
        imgSettings={};
        if(object(c.imageSettings.render)){ imgSettings.render={}; for(const k of renderKeys) if(own(c.imageSettings.render,k)) imgSettings.render[k]=c.imageSettings.render[k]; }
        if(own(c.imageSettings,"imageSeed")) imgSettings.imageSeed=c.imageSettings.imageSeed;
        if(object(c.imageSettings.policy)) imgSettings.policy={...c.imageSettings.policy};
        if(object(c.imageSettings.chat)) imgSettings.chat=structuredClone(c.imageSettings.chat);
        if(!Object.keys(imgSettings).length) imgSettings=null;
      }
      const byName=cast.slice(1).filter(x=>x.name===c.name);
      const normalTarget=c.role==="main" ? cast[0] : byName.find(x=>x.id===c.id) || (byName.length===1 ? byName[0] : null);
      entries.push({c,prompt,normalTarget,imgSettings});
    }
    const assignEntry=(entry,target)=>{
      const c=entry.c;
      if(!target||used.has(target.id)) { skipped.push(c.name || c.role); return; }
      map.set(c.id,target.id);used.add(target.id);updates.push({target,prompt:entry.prompt,imgSettings:entry.imgSettings});
    };
    if(scopedChar) for(const entry of entries) if(entry.c.role!=="main" && ((entry.normalTarget && entry.normalTarget.id===scopedChar.id) || (entry.c.name && labelKey(entry.c.name)===labelKey(scopedChar.name)))) assignEntry(entry,scopedChar); // scoped solo import of a group template: the cast entry for THIS character applies even though they're the destination main
    for(const entry of entries) {
      const target=entry.c.role==="main" ? (scopedChar && !used.has(scopedChar.id) ? scopedChar : cast[0]) : entry.normalTarget;
      assignEntry(entry,target);
    }
    const mapped=id=>map.get(id) ?? (!sourceIds.has(id)&&cast.some(c=>c.id===id)?id:undefined);
    if(policy.excludedCharacterIds) policy.excludedCharacterIds=[...new Set(policy.excludedCharacterIds.map(mapped).filter(id=>id!=null))];
    if(own(policy,"povCharacterId")) {
      const id=mapped(policy.povCharacterId);
      if(id==null) {
        if(policy.povCharacterId!=null) policy.composition="standard";
        policy.povCharacterId=null;policy.povCharacterName=null;
      } else {
        policy.povCharacterId=id;policy.povCharacterName=cast.find(c=>c.id===id)?.name.slice(0,40) ?? null;
      }
    }
    // Saved looks: remap the look maps onto destination characters with
    // the same ID mapping as prompt entries (-1 = you stays; unmatched
    // source IDs drop). Merge semantics per map: null or {} clears the
    // map for EVERYONE; a non-empty map overwrites only the people the
    // template covers (matched characters + you) and preserves look
    // entries of destination characters the template doesn't mention.
    // apply() also writes each person's canonical look blob from the
    // FINAL merged maps (lookBlobs below) so the periodic look sync
    // cannot overwrite the import with stale per-character data.
    const lookKeys=["characterLocks","characterBaseLooks","characterLookSets","characterActiveLook","characterLookEnabled"];
    let lookBlobs=null, lookMergePlan=null;
    const origPolicyRaw=cd[window.imgTools.POLICY_KEY];
    const origPolicy=origPolicyRaw&&typeof origPolicyRaw==="object"&&!Array.isArray(origPolicyRaw)?origPolicyRaw:{};
    if((!old||fromCharFmt) && lookKeys.some(k=>own(policy,k))) {
      for(const key of lookKeys) {
        if(!own(policy,key) || policy[key]==null) continue;
        const out={};
        for(const [k,v] of Object.entries(policy[key])) { const nid=mapped(Number(k)); if(nid!=null) out[String(nid)]=v; }
        policy[key]=out;
      }
      for(const key of Object.keys(policy.characterActiveLook||{})) {
        const sets=(policy.characterLookSets||{})[key];
        const av=policy.characterActiveLook[key];
        if(!Array.isArray(sets) || !(av>=0 && av<sets.length)) delete policy.characterActiveLook[key];
      }
      lookMergePlan={covered:new Set([...updates.map(u=>u.target.id),-1])};
    }
    const pkey=window.imgTools.POLICY_KEY;
    if(!charOnly){
      merge(cd,chat);
      if(Object.keys(render).length) cd.waImageRender=merge({...cd.waImageRender},render);
      if(Object.keys(policy).length) cd[pkey]=merge({...cd[pkey]},policy);
    }
    if(lookMergePlan) {
      const finalPol=charOnly?{}:(cd[pkey]||(cd[pkey]={}));
      for(const key of lookKeys) {
        if(!own(policy,key)) continue;
        const incoming=policy[key];
        if(incoming==null) continue; // merge() already deleted the key (clear-all)
        if(Object.keys(incoming).length===0) { finalPol[key]={}; continue; }
        const mergedMap=charOnly?{}:{...(origPolicy[key]&&typeof origPolicy[key]==="object"&&!Array.isArray(origPolicy[key])?origPolicy[key]:{})};
        for(const cid of lookMergePlan.covered) delete mergedMap[String(cid)];
        Object.assign(mergedMap,incoming);
        finalPol[key]=mergedMap;
      }
      if(finalPol.characterActiveLook&&typeof finalPol.characterActiveLook==="object") {
        for(const key of Object.keys(finalPol.characterActiveLook)) {
          const sets=finalPol.characterLookSets?.[key], av=finalPol.characterActiveLook[key];
          if(!Array.isArray(sets) || !(av>=0 && av<sets.length)) delete finalPol.characterActiveLook[key];
        }
      }
      // Mirror convention: only explicit false entries are stored.
      if(finalPol.characterLookEnabled&&typeof finalPol.characterLookEnabled==="object") {
        for(const key of Object.keys(finalPol.characterLookEnabled)) if(finalPol.characterLookEnabled[key]!==false) delete finalPol.characterLookEnabled[key];
      }
      if(!charOnly&&!Object.keys(finalPol).length) delete cd[pkey];
      const forId=id=>({
        lock:typeof finalPol.characterLocks?.[String(id)]==="string" ? finalPol.characterLocks[String(id)] : "",
        sets:Array.isArray(finalPol.characterLookSets?.[String(id)]) ? finalPol.characterLookSets[String(id)] : [],
        active:Number.isInteger(finalPol.characterActiveLook?.[String(id)]) ? finalPol.characterActiveLook[String(id)] : -1,
        base:typeof finalPol.characterBaseLooks?.[String(id)]==="string" ? finalPol.characterBaseLooks[String(id)] : "",
        on:finalPol.characterLookEnabled?.[String(id)]!==false
      });
      lookBlobs={you:forId(-1),chars:Object.fromEntries(cast.map(c=>[c.id,forId(c.id)]))};
    }
    const overrides=Object.fromEntries(cast.map(c=>[c.id,structuredClone(c)]));
    const changed=[];
    for(const {target,prompt,imgSettings} of updates) {
      if(own(prompt,"imagePromptTriggers")) {
        const local=localTriggers(target,names);
        const portable=triggerLines(prompt.imagePromptTriggers).filter(line=>!isIdentityTrigger(line,sourceNames)&&!local.includes(line));
        // Keep local trigger order when reimporting the same template unchanged.
        const existing=triggerLines(target.imagePromptTriggers);
        const existingPortable=existing.filter(line=>!local.includes(line));
        prompt.imagePromptTriggers=JSON.stringify(existingPortable)===JSON.stringify(portable) ? target.imagePromptTriggers ?? null : [...local,...portable].join("\n") || null;
      }
      const next=overrides[target.id];
      // Appearance notes live on the character's customData, not as a
      // top-level prompt field.
      let notesChanged=false;
      if(own(prompt,"appearanceNotes")) {
        const notes=prompt.appearanceNotes;
        delete prompt.appearanceNotes;
        let ncd=next.customData;
        if(typeof ncd==="string") { try { ncd=JSON.parse(ncd); } catch(e) { ncd={}; } }
        if(!ncd || typeof ncd!=="object" || Array.isArray(ncd)) ncd={};
        ncd={...ncd};
        if(notes) ncd.imageLock=notes; else delete ncd.imageLock;
        notesChanged=(ncd.imageLock??null)!==((target.customData&&typeof target.customData==="object"&&target.customData.imageLock)||null);
        next.customData=ncd;
      }
      merge(next,prompt);
      // Per-character render/seed overrides (groups): merge into the
      // character's waImageSettings; null sub-values delete that override.
      let imgChanged=false;
      if(imgSettings){
        let icd=next.customData;
        if(typeof icd==="string") { try { icd=JSON.parse(icd); } catch(e) { icd={}; } }
        if(!icd||typeof icd!=="object"||Array.isArray(icd)) icd={};
        icd={...icd};
        const cur=(icd.waImageSettings&&typeof icd.waImageSettings==="object")?{...icd.waImageSettings}:{};
        const newRender=(cur.render&&typeof cur.render==="object")?{...cur.render}:{};
        if(imgSettings.render) for(const [k,v] of Object.entries(imgSettings.render)){ if(v===null) delete newRender[k]; else newRender[k]=v; }
        if(Object.keys(newRender).length) cur.render=newRender; else delete cur.render;
        if(own(imgSettings,"imageSeed")){ if(imgSettings.imageSeed===null) delete cur.imageSeed; else cur.imageSeed=imgSettings.imageSeed; }
        if(object(imgSettings.policy)){
          const np={...imgSettings.policy};
          if(Array.isArray(np.excludedCharacterIds)) np.excludedCharacterIds=[...new Set(np.excludedCharacterIds.map(mapped).filter(id=>id!=null))];
          if(own(np,"povCharacterId")&&np.povCharacterId!==null){ const nid=mapped(np.povCharacterId); if(nid==null) delete np.povCharacterId; else np.povCharacterId=nid; }
          const curPol=(cur.policy&&typeof cur.policy==="object")?{...cur.policy}:{};
          for(const [k,v] of Object.entries(np)){ if(v===null) delete curPol[k]; else curPol[k]=v; }
          if(Object.keys(curPol).length) cur.policy=curPol; else delete cur.policy;
        }
        if(object(imgSettings.chat)){
          const curChat=(cur.chat&&typeof cur.chat==="object")?{...cur.chat}:{};
          for(const [k,v] of Object.entries(imgSettings.chat)){ if(v===null) delete curChat[k]; else curChat[k]=v; }
          if(Object.keys(curChat).length) cur.chat=curChat; else delete cur.chat;
        }
        if(!Object.keys(cur).length) delete icd.waImageSettings; else icd.waImageSettings=cur;
        let tcd=target.customData; if(typeof tcd==="string"){ try{ tcd=JSON.parse(tcd); }catch(e){ tcd=null; } }
        imgChanged=JSON.stringify(icd.waImageSettings||null)!==JSON.stringify((tcd&&typeof tcd==="object"&&tcd.waImageSettings)||null);
        next.customData=icd;
      }
      if(imgChanged || notesChanged || charKeys.some(k=>k!=="appearanceNotes"&&(next[k]??null)!==(target[k]??null))) changed.push(next);
    }
    return {thread,overrides,changed,skipped,lookBlobs,charOnly};
  }
  async function readFile(file) {
    if(file.size>750000) throw Error("Image template file is too large.");
    try {return JSON.parse(await file.text());}
    catch {throw Error("Could not read this file as JSON.");}
  }
  async function apply(threadId,data,{confirmImport=false,isCurrent=()=>true,scopedCharacterId=null}={}) {
    // Refuse invalid files up front with the full reason list; nothing
    // is applied (or even confirmed) when the file has problems.
    scopedCharacterId=scopedIdOf(scopedCharacterId);
    const problems=validateFile(data);
    if(problems.length) throw new Error(rejectionMessage(problems));
    const reviewed=await prepare(threadId,data,{scopedCharacterId});
    if(!isCurrent()) throw Error("Reopen Images in the intended settings scope and try again.");
    const persistent=!!reviewed.thread.customData.waPersistentTemplate, inherited=!persistent&&!reviewed.charOnly&&!reviewed.thread.customData.waIndividualChat;
    const names=reviewed.changed.map(c=>c.name);
    if(confirmImport||inherited||names.length) {
      const scope=reviewed.charOnly?(("character "+(names[0]||"")).trim()):(persistent?"Persistent":"Individual");
      const message=[reviewed.charOnly?"Apply this template to "+scope+" only? Chat-wide settings in the file will be skipped.":"Apply this template to "+scope+" image settings?",inherited?"This switches the chat to Individual settings.":"",confirmImport?"Any unsaved edits in Images will be discarded.":"",names.length?"Image prompt settings for these cards will change wherever those cards are used: "+names.join(", ")+".":"",reviewed.skipped.length?"Unmatched cast entries will be skipped: "+reviewed.skipped.join(", ")+".":""].filter(Boolean).join("\n\n");
      // Native confirm() silently returns false in sandboxed/modalless frames,
      // which made imports look like they did nothing. Prefer the app's own
      // modal (confirmAsync), falling back to native confirm only if absent.
      const confirmAsync=window.root?.confirmAsync;
      const waAsk=typeof confirmAsync==="function" ? confirmAsync(message) : window.confirm(message);
      let ok;
      try{
        // A confirmation that never answers (dialog lost to a re-render)
        // must fail loudly instead of leaving the import hanging forever.
        ok=await Promise.race([Promise.resolve(waAsk),new Promise(function(_,rej){ setTimeout(function(){ rej(new Error("The confirmation dialog didn't answer in time, so nothing was imported. Please try the import again.")); },120000); })]);
      }catch(e){ throw new Error("Import confirmation failed: "+((e&&e.message)||e)); }
      if(!ok) return null;
    }
    if(!isCurrent()) throw Error("The settings scope changed. Please try again.");
    const applied=await db.transaction("rw",db.threads,db.characters,async()=>{
      const p=await prepare(threadId,data,{scopedCharacterId});
      if(!!p.thread.customData.waPersistentTemplate!==persistent||p.changed.some(c=>!reviewed.changed.some(r=>r.id===c.id))) throw Error("The destination changed. Review the import again.");
      if(!p.charOnly){
        if(!persistent) Object.assign(p.thread.customData,{waIndividualChat:true,waChoiceMade:true});
        await db.threads.update(threadId,{customData:p.thread.customData});
      }
      if(p.changed.length) await db.characters.bulkPut(p.changed);
      return p;
    });
    if(persistent && window.waSetDefaultImageSeed) window.waSetDefaultImageSeed(applied.thread.customData?.imageSeed ?? null);
    // Write canonical look blobs for the imported looks, then mark the
    // thread mirror revs current — otherwise the periodic look sync
    // would overwrite the imported mirror with stale per-character blobs.
    if(applied.lookBlobs && window.lookLocks) {
      try {
        const ll=window.lookLocks.writeCharLookRecord ? window.lookLocks : (window.lookLocks._test||window.lookLocks);
        const revs={};
        for(const [id,blob] of Object.entries(applied.lookBlobs.chars||{})) {
          const r=await ll.writeCharLookRecord(Number(id),blob);
          if(r && r.rev>0) revs[String(id)]=r.rev;
        }
        const you=await ll.readYouLook();
        if(!applied.charOnly && you && you.userId!=null) {
          const r=await ll.writeYouLook(you.userId,applied.lookBlobs.you);
          if(r && r.rev>0) revs["-1"]=r.rev;
        } else if(applied.lookBlobs.you && (applied.lookBlobs.you.lock || applied.lookBlobs.you.base || (applied.lookBlobs.you.sets||[]).length || applied.lookBlobs.you.on===false)) {
          // No saved-user profile to hold the canonical "you" blob: pin
          // the mirror rev so the sync's empty-canon overlay cannot clear
          // the imported you-lock from this thread's mirror.
          revs["-1"]=Math.max(revs["-1"]||0,1);
        }
        if(!applied.charOnly && Object.keys(revs).length) {
          const patch=cd=>{ cd.lookLocksMirrorRevV1={...(cd.lookLocksMirrorRevV1&&typeof cd.lookLocksMirrorRevV1==="object"?cd.lookLocksMirrorRevV1:{}),...revs}; };
          if(window.__waPatchThreadCustomData) await window.__waPatchThreadCustomData(threadId,patch);
          else { const t=await db.threads.get(threadId); if(t){ const cd=t.customData||{}; patch(cd); await db.threads.update(threadId,{customData:cd}); } }
        }
      } catch(e) { console.warn("[waImageConfig] look blob sync after template apply failed:",e); try{ applied.lookSyncError=(e&&e.message)||String(e); }catch(_){} }
    }
    return applied;
  }
  const appliedMessage=p=>"Image settings applied. Existing images are unchanged."+(p.lookSyncError?" Look sync warning: "+p.lookSyncError+".":"")+(p.skipped.length?" Skipped unmatched cast: "+p.skipped.join(", ")+".":"");
  function download(value,name) {
    const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+"\n"],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  const el=(tag,text,cls)=>{const n=document.createElement(tag); if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
  function dialog(title) {
    const d=el("dialog",null,"wa-image-config"), h=el("header"), close=el("button","Close");
    close.onclick=()=>d.close(); h.append(el("h2",title),close);d.append(h);d.onclose=()=>d.remove();document.body.append(d);d.showModal();return d;
  }
  function upscaleExternal(url,onStatus) {
    // Bigger.pics embed protocol: open bigger.pics in a normal tab (must be a
    // user gesture), hand over the picture, get the upscaled Blob back when
    // the person taps "Send this back" there. No API key. Rejects readably.
    return new Promise((resolve,reject)=>{
      if(typeof url!=="string"||!/^data:image\/(png|jpeg|webp);base64,/.test(url)){reject(new Error("No generated image is available to send."));return;}
      const popup=window.open("https://bigger.pics/","_blank");
      if(!popup){reject(new Error("Allow pop-ups to open Bigger.pics to upscale this image."));return;}
      const context=crypto.randomUUID(), origin="https://app.bigger.pics";
      let target=null,settled=false;
      const timer=setInterval(()=>{if(popup.closed)done(reject,new Error("Bigger.pics was closed before the image was sent back."));},1000);
      const timeout=setTimeout(()=>done(reject,new Error("No result received. You can still download from Bigger.pics.")),600000);
      function cleanup(){window.removeEventListener("message",receive);clearInterval(timer);clearTimeout(timeout);}
      function done(fn,v){if(settled)return;settled=true;cleanup();fn(v);}
      function receive(e){
        if(e.origin!==origin||!e.data)return;
        try {if(e.source!==popup&&e.source?.top!==popup)return;}catch {return;}
        if(e.data.type==="bigger-pics-ready"&&!target){
          target=e.source;
          target.postMessage({type:"bigger-pics-image",url,name:"image",format:"jpeg",context},origin);
          onStatus?.("Image sent. Finish upscaling in Bigger.pics, then tap “Send this back”.");
        } else if(e.data.type==="bigger-pics-refused"){
          done(reject,new Error("Bigger.pics needs to open in a normal tab — it refused the image because it opened as a pop-up window."));
        } else if(e.source===target&&e.data.type==="bigger-pics-result"&&e.data.context===context&&e.data.blob instanceof Blob&&/^image\/(png|jpeg|webp)$/.test(e.data.blob.type)){
          done(resolve,e.data.blob);
        }
      }
      window.addEventListener("message",receive);
      onStatus?.("Opening Bigger.pics…");
    });
  }
  function addExternalUpscale(parent, getImage) {
    const note=el("p","Upscale with Bigger.pics sends this image to bigger.pics. No chat text or configuration file is sent.");
    const action=el("button","Upscale with Bigger.pics"), status=el("p");status.setAttribute("role","status");
    parent.append(note,action,status);
    action.onclick=()=>{
      const url=getImage();
      if(typeof url!=="string" || !/^data:image\/(png|jpeg|webp);base64,/.test(url)){status.textContent="No generated image is available to send.";return;}
      const popup=window.open("https://bigger.pics/","_blank");
      if(!popup){status.textContent="Allow pop-ups to open Bigger.pics.";return;}
      const context=crypto.randomUUID(), origin="https://app.bigger.pics";
      let target=null;
      const timer=setInterval(()=>{if(popup.closed){clear();status.textContent="Bigger.pics was closed.";}},1000);
      const timeout=setTimeout(()=>{clear();status.textContent="No result received. You can still download from Bigger.pics.";},600000);
      const clear=()=>{window.removeEventListener("message",receive);clearInterval(timer);clearTimeout(timeout);action.disabled=false;};
      function receive(e){
        if(e.origin!==origin||!e.data)return;
        try {if(e.source!==popup&&e.source?.top!==popup)return;}catch {return;}
        if(e.data.type==="bigger-pics-ready" && !target){
          target=e.source;
          target.postMessage({type:"bigger-pics-image",url,name:"chat-image",format:"jpeg",context},origin);
          status.textContent="Image sent. Finish upscaling in Bigger.pics.";
        } else if(e.source===target && e.data.type==="bigger-pics-result" && e.data.context===context && e.data.blob instanceof Blob && /^image\/(png|jpeg|webp)$/.test(e.data.blob.type)) {
          clear();
          const href=URL.createObjectURL(e.data.blob), a=el("a","Download upscaled image");
          a.href=href;a.download="chat-image-upscaled."+({"image/png":"png","image/webp":"webp"}[e.data.blob.type]||"jpg");
          const d=parent.closest("dialog"); d?.addEventListener("close",()=>URL.revokeObjectURL(href),{once:true});
          status.replaceChildren(a);
        }
      }
      action.disabled=true;
      parent.closest("dialog")?.addEventListener("close",clear,{once:true});
      window.addEventListener("message",receive);
      status.textContent="Opening Bigger.pics…";
    };
  }
  function openImageInfo(container,fallback) {
    const data=forImage(container) || fallback;
    const d=dialog("Image information");
    d.append(el("p",`${data.actual?.width || "?"} × ${data.actual?.height || "?"} px`),el("pre",JSON.stringify(data,null,2)));
    const b=el("button","Export this image’s recipe");b.onclick=()=>download(data,"chat-image-recipe.json");d.append(b);
    addExternalUpscale(d,()=>originalImages.get(container) || container.dataset.waImageDataUrl || container.querySelector("img")?.src);
  }
  function downloadTemplate(data) {
    const {render,chat,policy,characters}=data.settings;
    download({format,version:2,settings:{render,chat,policy,characters},help:templateHelp()},"chat-image-template.json");
  }
  /* Generation guide: one structured source renders the styled HTML page,
     the in-app viewer, and the Markdown download. It documents how every
     template option affects image generation. */
  const guideCss = `
.wa-guide{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#20242b;line-height:1.6;font-size:15px}
.wa-guide *{box-sizing:border-box}
.wa-guide .g-hero{background:linear-gradient(135deg,#14532d,#166534 55%,#0f766e);color:#fff;border-radius:14px;padding:26px 28px;margin-bottom:22px}
.wa-guide .g-hero h1{margin:0 0 6px;font-size:26px;line-height:1.25}
.wa-guide .g-hero p{margin:0;opacity:.92;font-size:15px}
.wa-guide .g-toc{background:#f1f5ef;border:1px solid #dce7d8;border-radius:12px;padding:16px 20px;margin-bottom:22px}
.wa-guide .g-toc h2{margin:0 0 8px;font-size:15px;text-transform:uppercase;letter-spacing:.06em;color:#2f5d3a}
.wa-guide .g-toc ol{margin:0;padding-left:20px;columns:2;column-gap:32px}
.wa-guide .g-toc li{margin:3px 0;break-inside:avoid}
.wa-guide .g-toc a{color:#166534;text-decoration:none}
.wa-guide .g-toc a:hover{text-decoration:underline}
.wa-guide section{background:#fff;border:1px solid #e3e8e2;border-radius:14px;padding:20px 24px;margin-bottom:18px;box-shadow:0 1px 3px rgba(20,40,25,.05)}
.wa-guide h2{font-size:20px;margin:2px 0 10px;color:#17351f;border-bottom:2px solid #e6efe3;padding-bottom:8px}
.wa-guide h3{font-size:16px;margin:16px 0 6px;color:#24522f}
.wa-guide p{margin:8px 0}
.wa-guide ul,.wa-guide ol{margin:8px 0;padding-left:22px}
.wa-guide li{margin:4px 0}
.wa-guide code{background:#eef3ec;border:1px solid #d9e4d4;border-radius:5px;padding:1px 5px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.88em;color:#14532d}
.wa-guide pre{background:#0f2118;color:#d7f0dd;border-radius:10px;padding:14px 16px;overflow:auto}
.wa-guide pre code{background:none;border:none;color:inherit;padding:0}
.wa-guide table{border-collapse:collapse;width:100%;margin:12px 0;font-size:14px}
.wa-guide th{background:#eaf2e6;color:#17351f;text-align:left;padding:8px 10px;border:1px solid #d5e0d0}
.wa-guide td{padding:8px 10px;border:1px solid #e1e7df;vertical-align:top}
.wa-guide tr:nth-child(even) td{background:#f7faf5}
.wa-guide td:first-child{font-weight:600;white-space:nowrap}
.wa-guide .g-note{background:#fff8e6;border:1px solid #f0dfae;border-radius:10px;padding:12px 16px;margin:12px 0}
.wa-guide .g-note strong{color:#7a5b00}
.wa-guide .g-foot{color:#6b7280;font-size:13px;text-align:center;margin:6px 0 2px}
@media(max-width:640px){.wa-guide .g-toc ol{columns:1}.wa-guide section{padding:14px 16px}.wa-guide td:first-child{white-space:normal}.wa-guide td{overflow-wrap:break-word}.wa-guide code{overflow-wrap:anywhere}}
`;
  function guideSections() {
    return [
      {title:"The template file at a glance", blocks:[
        {p:"A template is a JSON file you export from **Images → Export template** and import into any chat. It carries every saved image setting — but deliberately **not** character descriptions, scene state, or the images themselves, because those are derived from the destination chat's own characters and story."},
        {table:{head:["Part","What it is"],rows:[
          ["`format` / `version`","Must be `\"perchance-chat-image-config\"` and version `2` (legacy `1` files still import, with look maps stripped). Anything else is rejected."],
          ["`settings.render`","How the picture is rendered: orientation, enhancement, upscale, background removal, guidance scale."],
          ["`settings.chat`","Chat-level generation behaviour: seed, style, visual context, auto-images, and your appearance notes."],
          ["`settings.policy`","Who is pictured and how: exclusions, POV composition, base-appearance/look locks, anatomy & pose helpers, mood-in-images."],
          ["`settings.characters[]`","One entry per character: how they map onto the destination chat (`id`/`role`/`name`) plus their 8 image-prompt fields."],
          ["`help`","Documentation only. Ignored on import; safe to read, harmless to delete."]
        ]}},
        {p:"**`null` means reset.** Every exported key is always present. Setting a key to `null` clears that destination setting back to its default; a non-null value overwrites it. (The look maps are the special case: `null` or `{}` clears the whole map for everyone — see *Import semantics*.)"},
        {p:"**Validation is strict.** Before anything is applied, the file is checked for missing sections/keys, unknown fields, wrong types, out-of-range numbers, bad enum values, duplicate character IDs, and malformed look/character entries. A bad file is refused with a bulleted reason list and **nothing is applied** — fix the file and import it again."},
        {note:"Not in the template (by design): character descriptions and personas, identity trigger lines (\"Chloe: …\" lines stay with the destination character), scene backgrounds/state, saved pose references, and live state such as current moods. The template changes *settings*, never who your characters are."}
      ]},
      {title:"How one image is assembled", blocks:[
        {p:"Every generated image is built by layering text in a fixed order. Understanding the order tells you exactly how strong each option is:"},
        {list:[
          "**POV composition affix** — viewpoint framing wording when first-person composition is on.",
          "**@prepend trigger lines** — matched keyword text that goes first (see *Triggers & tokens*).",
          "**Style start text** — the chosen style preset's opening words.",
          "**Creator starter** — the pictured character's `imagePromptPrefix`.",
          "**The caption** — the `<image>…</image>` text (or whatever prompt was requested).",
          "**Mood clause** — the pictured people's current mood as expression/body language (when `moodInImages` is on).",
          "**Append trigger lines** — matched keyword text at normal position.",
          "**Appearance block** — \"Characters in this image…\" base descriptions and look locks for pictured people.",
          "**Creator ending** — `imagePromptSuffix`, then style end text, then `imagePromptOptions` free text."
        ]},
        {p:"After layering, the request is *resolved*: `(token:::) `directives are extracted from every layer, the **enhancement text is prepended at the very front**, negatives are merged, the anatomy affix and (when applicable) a pose clause are appended, extreme close-ups are rewritten, and the positive prompt is truncated to the provider's **4,000-character limit, front first** — early layers always win, so keep what matters most early."},
        {note:"**Precedence:** saved chat settings beat prompt tokens for seed, guidance scale, background removal and fixed orientation. Between competing tokens, the last valid one wins. Anything unrecognized is ignored with a warning (visible in the image's ⓘ *Image information*)."}
      ]},
      {title:"Render options (`settings.render`)", blocks:[
        {table:{head:["Option","Values","How it affects generation"],rows:[
          ["`orientation`","`auto`, `portrait-default`, `portrait`, `landscape`","Fixed modes force the native size — portrait 512×768, landscape 768×512 — and override any `(resolution:::)`. `auto` honors an explicit valid resolution token (512×768, 768×512), else infers shape from prompt words (\"wide shot\", \"selfie\"…), else falls back to portrait. Square sizes are not offered: a square request (512×512, 768×768, \"square\", 1:1, or a legacy `\"square\"` orientation in an old template) is normalized to portrait."],
          ["`enhancement`","see enhancement table below (default `none`)","Adds a short quality/texture phrase at the very front of every prompt in this chat (e.g. HDR tonal range, soft focus, film grain). `none` adds nothing."],
          ["`upscale`","`1` or `2`","`2` resizes the finished image to double width/height locally on the canvas after generation. No extra AI detail is invented — pixels are enlarged smoothly — but you get a bigger file."],
          ["`removeBackground`","`true`, `false`, `null`","Asks the provider to cut the subject out (transparent/removed background). A saved chat value (`true`/`false`) always wins over a `(removeBackground:::) `prompt token; `null` follows the prompt token, else keeps the background."],
          ["`guidanceScale`","whole number 1–30, or `null`","How literally the model follows the prompt. Higher = stricter wording adherence (and more artifacts on hard poses); lower = freer, more \"model taste\". A saved chat value overrides prompt tokens. The anatomy guard raises it to at least 12, extreme close-ups to at least 15."]
        ]}},
        {h3:"Enhancement catalog (`enhancement`)"},
        {p:"The exact text each value prepends to every positive prompt (empty = nothing added):"},
        {table:{head:["Value","Label","Text added"],rows:Object.entries(enhancements).map(([k,[label,text]])=>["`"+k+"`",label,text||"*(nothing)*"])}}
      ]},
      {title:"Chat options (`settings.chat`)", blocks:[
        {table:{head:["Option","Values","How it affects generation"],rows:[
          ["`imageSeed`","0–4294967295, `-1`, or `null`","The generation seed. Export stores the *effective* seed (this chat's seed, else the default seed). A saved chat seed overrides `(seed:::) `tokens. Same seed + same prompt + same settings ≈ same image — handy for variations on demand. `-1`/`null` = let the provider choose."],
          ["`imageStyleId`","style ID, `\"\"`, or `null`","Chat-wide style preset. Its start text goes before the creator starter and its end text after the creator ending. A character's own `imageStyleId` wins for that character (in groups, authorship decides)."],
          ["`visualContextEnabled`","`true` / `false` (default on)","When on, the newest kept image in the chat is shown to the text model on future replies, so descriptions, outfits and scene details in *captions it writes* stay visually consistent. Indirect, but real: better captions → better images."],
          ["`__autoImageEnabled`","`true` / `false`","Master switch for automatic illustrations: the AI attaching generated images to her own replies without you asking."],
          ["`__autoImageWho`","`{main, user, narrator, others}` booleans","Chooses *whose* messages may auto-attach images: main character, you, narrator, or other characters. All four keys are required."],
          ["`imageLock`","`{u: text, n: text}` or `null`","Appearance notes for you (`u`) and the narrator (`n`). These are fed to the *text* model as an IMAGE CONSISTENCY block so the captions it writes describe people consistently — they are **not** pasted into the image prompt directly. Per-character notes live in each character's `appearanceNotes` instead."]
        ]}}
      ]},
      {title:"Policy options (`settings.policy`)", blocks:[
        {p:"Policy decides *who* is pictured and which consistency helpers run. Booleans default ON unless noted; only non-default values are stored in the chat, but exports always list every key."},
        {table:{head:["Option","Values","How it affects generation"],rows:[
          ["`excludeUser`","bool","You are never pictured. Your name/description is kept out of the appearance block and locks, and auto-image framing treats you as absent."],
          ["`excludedCharacterIds`","array of IDs (`-1` = you, `-2` = narrator)","Listed people are never pictured: their triggers, base appearance and locks are suppressed even if named in the caption. IDs are remapped on import."],
          ["`composition`","`standard` / `firstPerson`","First-person POV framing: a viewpoint affix is added, the caption is rewritten into the viewpoint character's perception, and that character is **not** shown as a separate person (see *POV & composition*)."],
          ["`povCharacterId`","character ID, `-1`, or `null`","Whose eyes in first-person mode (`-1` = you). Remapped to the destination main/roster on import; an unmappable ID safely falls back to `standard`."],
          ["`povPronouns`","`\"\"`, `he`, `she`","Controls embodied foreground wording for the viewpoint character (`she` = breasts described for the foreground body; `he`/auto = neutral torso wording)."],
          ["`povShowBody`","bool (default on)","Whether the viewpoint character's own foreground body (hands/arms/torso) appears at the frame edges. Off = pure eye-view."],
          ["`povKeepNude`","bool (default off)","During sexual/intimate scenes, pictured people stay nude instead of the model re-dressing them. No effect on non-intimate scenes."],
          ["`baseAppearanceLock`","bool","Appends a *Characters in this image (depict each EXACTLY as described…)* block built from each pictured person's description (outfit words stripped, so clothes can still follow the story) — or from their saved `characterBaseLooks` when present. Applies to people named in the prompt (and authors writing selfies). This is the main consistency lever."],
          ["`baseAppearanceCloseUp`","bool (default on)","Extreme close-up handling: when a caption asks for a tight body-part crop, the prompt forces a tight crop with the face stated out of frame, face terms go to the negative prompt, names are depersonalized, and guidance is raised to ≥15. Lower-waist crops (ass/thighs/hips/waist/stomach/legs) additionally ban hair from the picture entirely; breast close-ups keep the usual hair behaviour. A frequency cooldown also applies (see *Built-in safety extras*). Off = close-ups keep ordinary framing."],
          ["`anatomyGuard`","bool (default on)","Adds anatomy-coherence wording (correct joints, five-finger hands, believable contact, separate people never merged) plus bad-anatomy negatives to every image, and raises guidance to ≥12 on full shots. Aimed at complicated poses."],
          ["`anatomyRetry`","bool (default on)","After generation, AI vision checks risky-pose frames (kneeling, bent over, legs raised/spread, intertwined) for extra/duplicated limbs or fused fingers; flawed frames get one automatic repair attempt followed by a re-check (best frame kept). The ⚕ button on any image runs the same check manually and can perform up to 2 repair attempts."],
          ["`poseReference`","bool (default on)","Picks one saved pose reference (saved via the 🎞 button on a finished image, described by AI vision) and appends *\"pose reference - match this pose exactly: …\"*. The pick is stable per caption. Skipped on close-ups and captions with no person."],
          ["`moodInImages`","bool (default on)","Adds each pictured person's current mood (expression + body language, intensity-weighted) right after the caption. See *Mood in images*."],
          ["`outfitLock`","bool (default on)","Keeps each pictured person's current outfit (active saved look, else lock text) identical from image to image, carried forward from their previous photo. Clothing only changes when the caption undresses/re-dresses them or names another saved look. Applies per person, including every group member. See *Outfit lock & gradual undressing*."],
          ["`gradualUndress`","bool (default on)","Undressing removes exactly one clothing layer per photo along a direct path (outerwear → top → bra/lingerie → bottoms → underwear → nude) instead of jumping straight to nude. Off = an undressing caption may strip fully. Re-dressing restores one layer at a time in reverse."],
          ["`characterLocks`","map — see *Looks*","Fixed per-person lock text appended for pictured people."],
          ["`characterBaseLooks`","map — see *Looks*","Saved base appearance per person (replaces auto-derived description)."],
          ["`characterLookSets`","map — see *Looks*","Named look/outfit library per person."],
          ["`characterActiveLook`","map — see *Looks*","Which saved look is current, per person."],
          ["`characterLookEnabled`","map — see *Looks*","Per-person on/off for locks (only `false` entries are stored)."]
        ]}}
      ]},
      {title:"Looks in detail (the five `character…` maps)", blocks:[
        {p:"Looks keep a person rendering as *themselves* across images. For each pictured person (named in the prompt, or the message's author, or — when only one person has locks in the chat — everyone), an appearance block line is appended after the caption: `- Name: <text>`. A person's saved **base** and **lock** texts are combined (base first), and outfit words are stripped from bases so clothing can follow the story; lock text is used verbatim."},
        {table:{head:["Map","Shape","Effect"],rows:[
          ["`characterLocks`","`{ \"<id>\": \"text ≤500 chars\" }`","The fixed lock text for that person — the words that must always apply (features, marks, signature details). Exported even when the look is switched off."],
          ["`characterBaseLooks`","`{ \"<id>\": \"text ≤500 chars\" }`","A hand-saved base appearance. When present it replaces the auto-derived description under `baseAppearanceLock`, and it is prepended to the lock text."],
          ["`characterLookSets`","`{ \"<id>\": [{\"n\": name, \"t\": text}] }`","A library of named looks/outfits per person (max 40 each). Names (`n`) are labels; texts (`t`) are what the generator sees when that look is active."],
          ["`characterActiveLook`","`{ \"<id>\": index }`","Which set entry is the person's current look. Indexes outside the set are dropped on import. `-1`/absent = no active look."],
          ["`characterLookEnabled`","`{ \"<id>\": false }`","Switches a person's look off for generation (lock text hidden from prompts) while keeping the text stored and exported. Only explicit `false` values are kept; `true` entries are normalized away."]
        ]}},
        {note:"Keys are character IDs from `characters[]` (plus `-1` for you; the narrator has no look maps). On import, IDs are remapped through the character mapping, each person's canonical look record is rewritten so the background look-sync cannot resurrect stale data, and maps merge **per entry**: people the template covers are overwritten, everyone else keeps their looks — unless a whole map is `null`/`{}`, which clears it for everyone."}
      ]},
      {title:"POV & composition deep dive", blocks:[
        {p:"With `composition: \"firstPerson\"`, the camera *is* the viewpoint character (`povCharacterId`):"},
        {list:[
          "A first-person affix frames the shot from their eyes; hands/forearms/torso may appear as **their own** foreground body when `povShowBody` is on — never as a separate person standing in the scene.",
          "The caption is sanitized into viewpoint terms: third-person references to the viewpoint character are removed/rewritten so the model doesn't draw them facing the camera.",
          "The viewpoint character's identity triggers, base appearance and locks are suppressed (their description would otherwise pull them into the picture as someone else).",
          "`povPronouns: \"she\"` switches the foreground-body wording to include breasts; `he`/`\"\"` keeps neutral torso wording.",
          "`povKeepNude` only bites during sexual/intimate scenes — other scenes keep current outfits.",
          "If `povCharacterId` can't be mapped on import, composition safely falls back to `standard` instead of guessing."
        ]},
        {p:"Everything else in the policy still applies in POV mode (other pictured people get appearance blocks, mood clauses, anatomy guard, pose references)."}
      ]},
      {title:"Character entries (`settings.characters[]`)", blocks:[
        {p:"Each entry maps one source character onto the destination chat and carries their prompt fields. Mapping rules:"},
        {list:[
          "`role: \"main\"` always maps to the destination's main character, whatever `id`/`name` say (there may be at most one main entry; names are ignored for it).",
          "`role: \"cast\"` matches a destination character by **ID + name**, or by **unique name** — that's how templates survive renumbering after a reset. On a scoped per-character page in a group chat, a cast entry for that character targets them first; otherwise the file's main entry targets that scoped character (so a solo template updates the character whose page you're on, whichever character that is).",
          "Entries that match nobody are **skipped and reported** in the import status; they don't block the rest of the import.",
          "IDs must be unique within the file; cast entries require a `name`. IDs also drive the remapping of policy references (`excludedCharacterIds`, `povCharacterId`, look-map keys)."
        ]},
        {table:{head:["Prompt key","Effect on generation"],rows:[
          ["`imagePromptPrefix`","The creator/starter text for this character's photos. `{{char}}`/`{{user}}` are replaced with names, Perchance `{a|b}` choices are evaluated, and legacy style-preset IDs are recognized. Placed before the caption — strong position."],
          ["`imagePromptSuffix`","The ending text, placed after the appearance block (before style end + generation options). Same name/syntax handling as the prefix."],
          ["`imagePromptSufNeg`","Negative-prompt text for this character. Merged (deduplicated) with POV negatives, `(negativePrompt:::) `tokens, the always-on quality/text guards, and anatomy/close-up negatives."],
          ["`imagePromptTriggers`","Keyword lines — see *Triggers & tokens*. Identity lines (starting with the character's own name) are destination-local: excluded from exports and preserved on import; all other lines travel with the template."],
          ["`imagePromptGuidance`","Where the character's `(guidanceScale:::) `token comes from — normally exactly that token. Concatenated with prefix/suffix/custom tokens, so any conflicting chat guidance still wins in `resolve()`."],
          ["`imagePromptOptions`","Generation options text: `(token:::) `directives for this character plus free text that lands at the very end of the positive prompt (before anatomy/pose appends)."],
          ["`imageStyleId`","This character's own style preset. When set, it replaces the chat style for photos authored by this character. `\"\"` = no style text."],
          ["`appearanceNotes`","Free-text appearance notes. Stored on the character (`customData.imageLock`) and fed to the *text* model as IMAGE CONSISTENCY guidance while captions are written — like `chat.imageLock`, it shapes captions rather than being pasted into the image prompt."]
        ]}}
      ]},
      {title:"Triggers & inline tokens", blocks:[
        {h3:"Keyword trigger lines (`imagePromptTriggers`)"},
        {p:"One rule per line, matched against the **original caption only** (never against style/starter text), case-insensitively:"},
        {code:"Rain: rainy street, wet pavement, neon reflections\n@prepend Rain: cinematic wide establishing shot\n/webcam|livestream|stream/: webcam footage look, screen glow, slight lag blur"},
        {list:[
          "`keyword: text` — fires when the keyword appears as a word in the caption.",
          "`@prepend keyword: text` — the text goes *before* the style/starter layers instead of after the caption.",
          "`/regex/flags: text` — regular-expression match against the caption.",
          "`{{char}}` / `{{user}}` inside trigger text are replaced with names before use.",
          "A trigger whose text merely repeats the person's saved base look is skipped (the appearance block already says it).",
          "Lines belonging to excluded people are dropped. Identity lines (`TheirName: …`) never travel in templates — see *Import semantics*."
        ]},
        {h3:"Inline `(token:::value)` directives"},
        {p:"Recognized anywhere in prefix/suffix/guidance/options/triggers/caption. Each is consumed once during resolution:"},
        {table:{head:["Token","Effect / precedence"],rows:[
          ["`(seed:::) `","Requested seed. Overridden by a saved chat seed."],
          ["`(guidanceScale:::) `","Requested guidance 1–30. Overridden by saved chat guidance."],
          ["`(resolution:::) `","Explicit size (512×768 / 768×512; square sizes are normalized to portrait). Honored under `auto` orientation; fixed orientation overrides it."],
          ["`(negativePrompt:::) `","Extra negative text, merged into the negative prompt (deduplicated)."],
          ["`(removeBackground:::) `","`true`/`false` background removal request. Overridden by a saved chat `removeBackground`."],
          ["`(width:::) ` / `(height:::) ` / `(style:::) `","Passed through as provider option hints; the shape is still decided by orientation/resolution rules above."],
          ["`(saveTitle:::) ` / `(saveDescription:::) `","Gallery title/description metadata for the finished image."],
          ["anything else","Ignored, with a warning in the image's information panel. Sampler/steps are provider-controlled."]
        ]}}
      ]},
      {title:"Mood in images", blocks:[
        {p:"When `moodInImages` is on (default), the image author's current mood — the same state shown by the badge beside their name — is translated into expression and body language placed right after the caption, so the photo *shows* how they feel. Roster characters named in the caption get their own labelled clause (up to two)."},
        {table:{head:["Intensity","Adverb","Prompt weight"],rows:[
          ["1","faintly","0.75"],["2","subtly","0.9"],["3","clearly","1.05"],["4","strongly","1.25"],["5","overwhelmingly","1.5"]
        ]}},
        {list:[
          "Example: playful at 4 → *(playful giggling expression, sparkling amused eyes, light animated body language, strongly playful mood:1.25)*.",
          "Mood words map through descriptor families (joyful, playful, proud, calm, nurturing, loving, bashful, longing, heated, dominant, submissive, sad, tired, bored, distant, anxious, afraid, angry, eerie, intense, flirty, mischievous…); custom moods fall back to \"<mood> expression, matching facial expression and body language\".",
          "A second mood at intensity ≥3 adds its descriptor without a weight; weaker second moods are left out to avoid clutter.",
          "Skipped for extreme close-ups (no face in frame), for the first-person POV viewpoint character, and for people excluded from images. The mood *state itself* is live chat state — it is not stored in the template, so each destination chat's current moods apply at generation time."
        ]}
      ]},
      {title:"Built-in safety & consistency extras", blocks:[
        {list:[
          "**Default negatives on every image:** low/worst quality, blurry, deformed, bad anatomy/hands, extra fingers/limbs, and text-protection terms (text, words, letters, numbers, captions, subtitles, labels, typography, writing, watermark, logo, signature, scribbles, graffiti) — merged into the separate negative field at zero positive-prompt cost.",
          "**Anatomy guard** (`anatomyGuard`): coherence wording + negatives on every image; guidance floor of 12 on full shots.",
          "**Anatomy auto-repair** (`anatomyRetry`): vision check + one automatic repair attempt and re-check on risky poses; manual ⚕ button per image can run up to 2 repair attempts.",
          "**Pose reference** (`poseReference`): a saved pose clause (*\"match this pose exactly: …\"*) appended for photos with people; stable per caption; managed with the 🎞 button on finished images.",
          "**Outfit lock & gradual undressing** (`outfitLock` + `gradualUndress`, both on by default): each pictured person's outfit is read from their active saved look (or lock text), classified into an ordered removal path — outerwear, top, bra/lingerie, bottoms, underwear, nude — and carried forward from their previous photo. With no clothing-changing caption the exact same state repeats (removed layers are also pushed to the negatives for the author). An undressing caption (\"takes off her jacket\", \"strips\", \"fully nude\"…) advances exactly one step per photo — naming a specific garment removes that layer — and a re-dressing caption steps back one layer at a time. Naming another saved look in the caption switches to it in full. Group members keep independent states. Turn `outfitLock` off for the older free-form wardrobe-continuity clause; turn `gradualUndress` off to allow one-caption full stripping.",
          "**Extreme close-ups** (`baseAppearanceCloseUp`): weighted tight-crop lead-in, \"face not showing\" restated at the end, face/name terms pushed to negatives, guidance floor 15, mood clause suppressed.",
          "**Lower-waist close-ups:** when the crop focuses at or below the waist (ass, thighs, hips, waist, stomach, legs), hair is barred from the picture entirely — a dedicated rule states no hair anywhere (not even strands falling into frame), hair/face clauses are stripped from the appearance block and style layers, and hair terms (hair strands, ponytail, bangs…) join the negatives; weighted frame-boundary wording (e.g. top edge cutting across the natural waist) was also added for hips/waist, stomach and legs. **Breast/chest close-ups are unchanged** — long hair may still spill over the shoulders and chest exactly as before.",
          "**Close-up frequency cooldown:** close-ups no longer fire back-to-back. If the pictured author's previous image was already an extreme close-up, a new close-up is suppressed to ordinary framing unless the caption explicitly says \"extreme close-up\" or \"macro shot\"; if a close-up appeared within the author's last 3 images, merely *implied* close-ups (\"focusing on her thighs\", \"tight crop on her waist\") are suppressed, while captions that explicitly say \"close-up\" still go through. Re-generating the same caption is never counted against itself.",
          "**4000-character limit:** prompts are fitted to 4,000 characters by trimming the middle at a sentence boundary — the front (your caption layers) and the end (locked descriptions) are kept, so layer order is still your priority order."
        ]}
      ]},
      {title:"Import semantics", blocks:[
        {list:[
          "**Validate first:** invalid files are refused with reasons and nothing is applied (see *The template file at a glance*). The Import button asks for confirmation before applying.",
          "**ID remapping:** the main entry maps to the destination main; cast entries match by ID+name or unique name; unmatched cast entries are skipped and named in the status. Exception: importing from a scoped per-character page in a group targets that page's character with the main entry when no cast entry names them. Policy IDs (`excludedCharacterIds`, `povCharacterId`, look-map keys) follow the same mapping (`-1` you and `-2` narrator stay).",
          "**Character descriptions/looks never travel:** look maps, `appearanceNotes` and `imageLock` in a file are ignored on import (exports write them as `null`), so a template can never overwrite a destination character's own appearance.",
          "**Appearance notes** in a file are ignored — they stay with their original character.",
          "**Trigger lines:** identity lines (and destination-seeded scene lines) stay local and are preserved; portable lines from the file are applied, replacing the destination's portable lines for matched characters.",
          "**Legacy v1 files** import with look maps, `imageLock` and scene keys stripped, and the old `autoImageOrientation` converted into `render.orientation`.",
          "**Exports are effective values:** e.g. the seed exported is the seed actually used. Character descriptions, appearance notes and looks are excluded by design."
        ]}
      ]},
      {title:"Recipes & tips", blocks:[
        {list:[
          "**Same character every time:** `baseAppearanceLock` on + a saved base look + a short lock text in `characterLocks`, then keep the chat seed fixed while you explore crops.",
          "**Lock an outfit, not a person:** put the outfit in `characterLookSets`, set `characterActiveLook` to its index, and leave the lock for identity features.",
          "**Mood-driven photos:** leave `moodInImages` on and let moods change naturally — intensity 4–5 moods (weight 1.25–1.5) visibly steer expression and posture; intensity 1–2 stay subtle.",
          "**Pure eye-view POV:** `composition: firstPerson`, `povCharacterId: -1`, `povShowBody: false`. Add `povKeepNude: true` only if intimate scenes keep getting re-dressed.",
          "**Fast cheap drafts:** native sizes (no 768×768), `enhancement: none`, guidance ~7. Square 512×512 is the fastest shape.",
          "**Text-free images:** the default negatives already fight text/watermarks; for stubborn cases add `clean unmarked image, no text anywhere` to the creator suffix.",
          "**Stop someone appearing:** add them to `excludedCharacterIds` (or turn on `excludeUser`) — their triggers and locks are suppressed too.",
          "**Front-load priorities:** because of the 4,000-character cut, put identity words in the creator starter and scene words in the caption; treat suffix/options as garnish.",
          "**Weighted emphasis:** ordinary prompt weighting like `(important detail:1.3)` works in any layer — reserve it for expressions, key props and contact points."
        ]},
        {note:"Stuck on a weird result? Open the image's ⓘ **Image information** — it shows the exact assembled prompt, negatives, seed, sources per layer, and any resolution warnings, which is the fastest way to see which option did what."}
      ]}
    ];
  }
  const guideEsc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const guideFmt = s => guideEsc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\*([^*]+)\*/g, "<em>$1</em>").replace(/`([^`]+)`/g, "<code>$1</code>");
  function guideBodyHtml() {
    const secs = guideSections();
    let toc = "<div class=\"g-toc\"><h2>Contents</h2><ol>" + secs.map((s, i) => `<li><a href=\"#wa-guide-s${i}\">${guideEsc(s.title)}</a></li>`).join("") + "</ol></div>";
    let body = secs.map((s, i) => {
      let inner = s.blocks.map(b => {
        if (b.p) return "<p>" + guideFmt(b.p) + "</p>";
        if (b.h3) return "<h3>" + guideFmt(b.h3) + "</h3>";
        if (b.note) return "<div class=\"g-note\">" + guideFmt(b.note) + "</div>";
        if (b.code) return "<pre><code>" + guideEsc(b.code) + "</code></pre>";
        if (b.list) return "<ul>" + b.list.map(x => "<li>" + guideFmt(x) + "</li>").join("") + "</ul>";
        if (b.table) return "<table><thead><tr>" + b.table.head.map(h => "<th>" + guideFmt(h) + "</th>").join("") + "</tr></thead><tbody>" + b.table.rows.map(r => "<tr>" + r.map(c => "<td>" + guideFmt(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table>";
        return "";
      }).join("\n");
      return `<section id=\"wa-guide-s${i}\"><h2>${guideEsc(s.title)}</h2>${inner}</section>`;
    }).join("\n");
    return toc + body;
  }
  function guideStandaloneHtml() {
    return "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>How image template options affect generation</title>\n<style>body{margin:0;background:#f4f7f2;padding:24px 14px 40px}.wa-guide{max-width:940px;margin:0 auto}" + guideCss + "</style>\n</head>\n<body>\n<main class=\"wa-guide\">\n<div class=\"g-hero\"><h1>How image template options affect generation</h1><p>Every option in a chat image template (`settings.render`, `settings.chat`, `settings.policy`, `settings.characters`) explained — what it does to the prompt, the size, the seed and the final picture, and how options interact and override each other.</p></div>\n" + guideBodyHtml() + "\n<p class=\"g-foot\">Generated from the app's built-in guide — the same guide is available from the <strong>Download generation guide</strong> button in Images settings.</p>\n</main>\n</body>\n</html>\n";
  }
  function guideMarkdownText() {
    const mdCell = s => guideFmtMd(s).replace(/\|/g, "\\|").replace(/\n+/g, " ");
    const out = ["# How image template options affect generation", "", "Every option in a chat image template (`settings.render`, `settings.chat`, `settings.policy`, `settings.characters`) explained — what it does to the prompt, the size, the seed and the final picture, and how options interact and override each other.", ""];
    for (const s of guideSections()) {
      out.push("## " + s.title, "");
      for (const b of s.blocks) {
        if (b.p) out.push(guideFmtMd(b.p), "");
        else if (b.h3) out.push("### " + guideFmtMd(b.h3), "");
        else if (b.note) out.push("> **Note:** " + guideFmtMd(b.note), "");
        else if (b.code) out.push("```", b.code, "```", "");
        else if (b.list) { for (const x of b.list) out.push("- " + guideFmtMd(x)); out.push(""); }
        else if (b.table) {
          out.push("| " + b.table.head.map(mdCell).join(" | ") + " |");
          out.push("| " + b.table.head.map(() => "---").join(" | ") + " |");
          for (const r of b.table.rows) out.push("| " + r.map(mdCell).join(" | ") + " |");
          out.push("");
        }
      }
    }
    out.push("---", "*Generated from the app's built-in guide (Images → Download generation guide).*", "");
    return out.join("\n");
  }
  function guideFmtMd(s) { return String(s ?? ""); }
  function downloadTextFile(text, name, type) {
    const url = URL.createObjectURL(new Blob([text], {type}));
    const a = document.createElement("a"); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function templateControls(threadId,{isCurrent,onApplied,scopedCharacterId=null}) {
    const wrap=el("div",null,"wa-image-template"), bar=el("div",null,"wa-ic-bar");
    const exp=el("button","Export current chat template"), imp=el("button","Import template"), guideBtn=el("button","Download generation guide");
    guideBtn.type="button"; guideBtn.title="Download the guide to how every template option affects image generation (HTML file)"; guideBtn.onclick=()=>downloadTextFile(guideStandaloneHtml(),"chat-image-generation-guide.html","text/html");
    const file=el("input"), status=el("p",null,"wa-image-template-status");
    status.style.whiteSpace="pre-line";
    exp.type=imp.type="button";exp.title="Download this chat's currently saved image template (chat-level settings plus every character's own settings) as JSON";file.type="file";file.accept=".json,application/json";file.hidden=true;
    status.setAttribute("role","status");
    const note=el("small","Templates use saved image settings only. Character descriptions, appearance notes, saved looks and scene data are NOT included — they stay with their character.");
    const run=async(label,fn)=>{
      exp.disabled=imp.disabled=true;wrap.setAttribute("aria-busy","true");status.textContent=label;
      try {await fn();} catch(e) {console.error("[waImageConfig]",e); status.textContent="Import/export failed: "+((e&&e.message)||String(e));}
      finally {exp.disabled=imp.disabled=false;wrap.removeAttribute("aria-busy");}
    };
    exp.onclick=()=>run("Preparing template…",async()=>{
      const data=await snapshot(threadId);
      if(!isCurrent()) throw Error("The settings scope changed. Please try again.");
      downloadTemplate(data);status.textContent="Current chat template exported.";
    });
    imp.onclick=()=>file.click();
    file.onchange=()=>{
      const f=file.files[0];file.value="";
      if(f) run("Reading template…",async()=>{
        const p=await apply(threadId,await readFile(f),{confirmImport:true,isCurrent,scopedCharacterId});
        status.textContent=p?appliedMessage(p):"Import canceled.";
        if(p) onApplied?.(p);
      });
    };
    bar.append(exp,imp,guideBtn);wrap.append(bar,note,status,file);return wrap;
  }
  async function fillConfig(threadId,{isCurrent=()=>window.activeThreadId===threadId,onApplied,scopedCharacterId=null}={},host) {
    const status=el("p","Loading configuration…","wa-ic-status");status.setAttribute("role","status");status.style.whiteSpace="pre-line"; host.append(status);
    try {
      const original=await snapshot(threadId);
      if(!host.isConnected)return;
      let current=structuredClone(original);
      status.textContent="";
      const info=el("p",`Native sizes: 512 × 768 portrait, 768 × 512 landscape. Square sizes are not offered — square requests normalize to portrait. An explicit resolution in a prompt (e.g. 512x768) is honored as written. Perchance controls the model, sampler, and steps.`);
      const settings=el("div",null,"wa-ic-grid"), editor=el("textarea"), previewHost=el("div",null,"wa-ic-preview"), plan=el("pre");
      editor.rows=12; editor.spellcheck=false;
      editor.setAttribute("aria-label","Editable image configuration JSON");
      const prompt=el("textarea");prompt.rows=2;prompt.setAttribute("aria-label","Sample image prompt");
      prompt.value="A portrait of {{char}} in warm afternoon window light";
      const choose=(label,key,items)=>{
        const l=el("label",label), sel=el("select");
        for(const [value,name] of items){const op=el("option",name);op.value=value;sel.append(op);}
        sel.onchange=()=>{try{current=JSON.parse(editor.value); if(!object(current.settings)) throw Error("Missing settings object."); current.settings.render ||= {};current.settings.render[key]=sel.value==="null"?null:["guidanceScale","upscale"].includes(key)?+sel.value:key==="removeBackground"?sel.value==="true":sel.value; refresh();}catch(e){status.textContent=e.message;}};
        l.append(sel);settings.append(l); return [key,sel];
      };
      const selects=[choose("Orientation","orientation",[["auto","Follow prompt / auto"],["portrait-default","Follow prompt / portrait fallback"],["portrait","Fixed portrait"],["landscape","Fixed landscape"]]),choose("Guidance","guidanceScale",[["null","Follow image prompt / default"],...Array.from({length:30},(_,i)=>[String(i+1),String(i+1)])]),choose("Prompt enhancement","enhancement",Object.entries(enhancements).map(([k,[name]])=>[k,name])),choose("Output size","upscale",[["1","Native"],["2","2× local resize"]]),choose("Background","removeBackground",[["null","Follow image prompt / default"],["false","Keep background"],["true","Remove background"]])];
      function refresh(){editor.value=JSON.stringify(current,null,2);for(const [k,n] of selects)n.value=String(own(current.settings.render,k) ? (current.settings.render[k] ?? (k==="orientation"?"auto":k==="enhancement"?"none":k==="upscale"?1:null)) : original.settings.render[k]);}
      refresh();
      const bar=el("div",null,"wa-ic-bar"), testbar=el("div",null,"wa-ic-bar"), file=el("input");file.type="file";file.accept=".json,application/json";file.hidden=true;file.setAttribute("aria-label","Import image configuration JSON");
      const details=el("details"), summary=el("summary","Editable configuration JSON");details.append(summary,editor);
      const requestDetails=el("details"), previewSummary=el("summary","Resolved test request");requestDetails.append(previewSummary,plan);
      let testJob=null;
      const button=(parent,text,f)=>{const b=el("button",text);b.onclick=async()=>{b.disabled=true;try{await f();}catch(e){console.error("[waImageConfig]",e);status.textContent=((e&&e.message)||String(e));}finally{b.disabled=false;}};parent.append(b);return b;};
      const read=()=>JSON.parse(editor.value);
      async function preview() {
        if(!prompt.value.trim()) throw new Error("Enter a sample image prompt.");
        const prepared=await prepare(threadId, read(),{scopedCharacterId});
        const core=prompt.value.trim().replace(/\{\{char\}\}/g,prepared.overrides[prepared.thread.characterId].name);
        const request=await window.waPreviewImageRequest(prepared.thread,core,prepared.thread.characterId,prepared.overrides);
        plan.textContent=JSON.stringify(request,null,2); requestDetails.open=true;
        status.textContent=[...request.warnings, ...(prepared.skipped.length?["Skipped unmatched characters: "+prepared.skipped.join(", ")]:[])].join(" ") || "Test request is ready. No settings saved.";
        return request;
      }
      button(testbar,"Inspect request",preview);
      button(testbar,"Generate test image",async()=>{
        if(testJob) throw Error("A test image is already generating.");
        const p=await preview();status.textContent="Generating test image…";
        previewHost.replaceChildren();
        const job=testJob=root.textToImagePlugin({...p.options,width:Math.max(120,Math.min((host.clientWidth||450)-40,450)),height:undefined,style:"",hideGalleryButtons:true});
        if(!job?.onFinishPromise) {testJob=null;throw Error("The image plugin rejected these options.");}
        previewHost.innerHTML=job.iframeHtml;
        previewHost.scrollIntoView({block:"nearest"});
        try{
          const result=await job.onFinishPromise;if(!host.isConnected)return;
           plan.textContent=JSON.stringify({...p,actual:{...readInputs(result.inputs),width:result.canvas.width,height:result.canvas.height}},null,2);
          const canvas=upscale(result.canvas,p.upscale);previewHost.replaceChildren(canvas);
          status.textContent=`Test image: ${canvas.width} × ${canvas.height} px. No settings saved.`;
          button(previewHost,"Download test image",()=>{const a=el("a");a.download="chat-image-test.png";a.href=canvas.toDataURL("image/png");a.click();});
          addExternalUpscale(previewHost,()=>result.dataUrl || result.canvas.toDataURL("image/png"));
        }finally {testJob=null;}
      });
      const buildCurrentData=async()=>{
        // Fresh saved snapshot, overlaid with this editor's edits (render
        // selects + hand-edited JSON sections that differ from the mount
        // snapshot), so values saved by other Images panels after this
        // config mounted are not lost. Legacy (v1) editor content is
        // normalized to the current key sets.
        const data=read();
        const fresh=await snapshot(threadId);
        const base=original.settings, mine=(data&&object(data.settings))?data.settings:{};
        const overlay=(freshSec,mySec,origSec)=>{ const out={...(freshSec||{})}; for(const [k,v] of Object.entries(mySec||{})) { if(JSON.stringify(v)!==JSON.stringify(origSec?origSec[k]:undefined)) out[k]=v; } return out; };
        const strip=(sec,keys)=>{ const out={}; for(const k of keys) if(own(sec,k)) out[k]=sec[k]; return out; };
        fresh.settings.render=strip(overlay(fresh.settings.render,mine.render,base.render),renderKeys);
        fresh.settings.chat=strip(overlay(fresh.settings.chat,mine.chat,base.chat),threadKeys);
        fresh.settings.policy=strip(overlay(fresh.settings.policy,mine.policy,base.policy),policyKeys);
        if(Array.isArray(mine.characters) && JSON.stringify(mine.characters)!==JSON.stringify(base.characters)) fresh.settings.characters=mine.characters;
        for(const c of fresh.settings.characters||[]) if(c.prompt) c.prompt=strip(c.prompt,charKeys);
        return fresh;
      };
      button(bar,"Export editor JSON",async()=>{
        const fresh=await buildCurrentData();
        await prepare(threadId,fresh,{scopedCharacterId});
        downloadTemplate(fresh);status.textContent="Image template exported.";
      });
      // Importing a file applies it right away (same confirm + validation
      // as the top Import template button) instead of only loading it
      // into the editor — loading without applying was a dead end users
      // mistook for a broken import. Hand-edited JSON still uses Apply.
      file.onchange=async()=>{try{const f=file.files[0];if(!f)return;const data=await readFile(f);const problems=validateFile(data);if(problems.length)throw new Error(rejectionMessage(problems));current=data;refresh();details.open=true;const p=await doApply(true);if(p){try{current=await snapshot(threadId);refresh();}catch(e){}}}catch(e){console.error("[waImageConfig]",e);status.textContent="Import failed: "+((e&&e.message)||String(e));}finally{file.value="";}};
      button(bar,"Import JSON",async()=>{file.click();});
      const doApply=async(confirmImport,notify=true)=>{
        const p=await apply(threadId,read(),{confirmImport,isCurrent,scopedCharacterId});
        if(p) {status.textContent=appliedMessage(p);if(notify)onApplied?.(p);}
        else status.textContent="Import canceled. Nothing was changed.";
        return p;
      };
      button(bar,"Apply to settings",()=>doApply(true));
      // No guide button here: the template bar above this editor always
      // carries the single "Download generation guide" button.
      // Category "Save changes" drives this AFTER the seed/style/who
      // panels have submitted (waSaveCategory flushes inline hosts last):
      // buildCurrentData overlays only this editor's changes vs its mount
      // snapshot onto a fresh DB snapshot, so hand-edited JSON wins for
      // the keys it touched while untouched keys keep the values those
      // panels just saved. No import confirm and no onApplied re-render
      // (the category save re-renders).
      host.__waSaveNow=async()=>{
        if(!isCurrent())return;
        try{
          const fresh=await buildCurrentData();
          const p=await apply(threadId,fresh,{confirmImport:false,isCurrent,scopedCharacterId});
          if(p) status.textContent=appliedMessage(p);
        }catch(e){ throw new Error("Image configuration could not be saved: "+((e&&e.message)||e)); }
      };
      const note=el("p","Guidance, orientation, and background act on the image request; enhancement adds prompt text. 2× only resizes the finished image. Character descriptions and outfits are edited under Main Character. Templates exclude character descriptions, appearance notes, and saved looks — those stay with their character. Review custom prompt text before sharing.");
      host.append(info,settings,note,bar,file,details,el("h3","Test a prompt without saving"),prompt,testbar,requestDetails,previewHost);
    }catch(e){status.textContent=e.message;}
  }
  async function open(threadId,opts={}) {
    const d=dialog("Image configuration");
    fillConfig(threadId,opts,d);
  }
  function inline(threadId,opts={}) {
    const wrap=el("div",null,"wa-ic-inline wa-inline-setting");
    fillConfig(threadId,opts,wrap);
    return wrap;
  }
  function inherit(template,thread,merged) {
    const cd=template.customData || {}, pkey=window.imgTools.POLICY_KEY;
    for(const key of [...threadKeys,"waImageRender","autoImageOrientation"]) if(!own(cd,key)) delete merged[key];
    // Keep legacy appearance maps as before, but apply the template's image controls and remap its main subject.
    const policy=merged[pkey];
    if(!policy) return;
    const next={...policy};
    const defaults=cd[pkey];
    for(const key of [...policyKeys,"povCharacterName"]) if(!own(defaults,key)) delete next[key];
    const ids=new Set(window.aht.rosterIds(thread));
    const idFor=id=>id===template.characterId ? thread.characterId : id;
    if(Array.isArray(next.excludedCharacterIds)) next.excludedCharacterIds=[...new Set(next.excludedCharacterIds.map(idFor).filter(id=>id<0||ids.has(id)))];
    if(next.povCharacterId!=null) {
      const old=next.povCharacterId, id=idFor(old);
      if(id<0||ids.has(id)) {next.povCharacterId=id;if(id!==old) delete next.povCharacterName;}
      else {next.composition="standard";delete next.povCharacterId;delete next.povCharacterName;}
    }
    // Remap saved-look maps the same way (source main -> destination main,
    // -1/you stays, non-roster IDs drop).
    for(const key of ["characterLocks","characterBaseLooks","characterLookSets","characterActiveLook","characterLookEnabled"]) {
      const m=next[key];
      if(!m || typeof m!=="object" || Array.isArray(m)) continue;
      const out={};
      for(const [k,v] of Object.entries(m)) { const id=idFor(Number(k)); if(id<0||ids.has(id)) out[String(id)]=v; }
      next[key]=out;
    }
    if(next.characterActiveLook && typeof next.characterActiveLook==="object") {
      for(const key of Object.keys(next.characterActiveLook)) {
        const sets=next.characterLookSets&&next.characterLookSets[key], av=next.characterActiveLook[key];
        if(!Array.isArray(sets) || !(av>=0 && av<sets.length)) delete next.characterActiveLook[key];
      }
    }
    merged[pkey]=next;
  }
  window.waImageConfig={resolve,combinePrompt,splitPrompt,fitMiddle,orientationLabel:t=>orientationLabels[prefs(t).orientation],upscale,upscaleExternal,readInputs,record,forImage,snapshot,prepare,validateCharacterImageSettings,mergeCharacterImageSettings,validateFile,inherit,templateControls,open,inline,openImageInfo,guideHtml:guideStandaloneHtml,guideMarkdown:guideMarkdownText};
})();
