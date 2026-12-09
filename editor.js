/* 内容管理（编辑模式）
   作用：让页面里的文案、作品、资产、过程图、剪辑片都能自己增删改，
        改完导出一份 data.js 覆盖原文件即可永久生效。
   数据：window.SITE_DATA（data.js）；临时草稿存 localStorage。 */
(function () {
  "use strict";

  var DRAFT_KEY = "site_draft_v1";
  var SITE = window.SITE_DATA || (window.SITE_DATA = { works: [], films: [], proc: [] });
  if (!SITE.meta) SITE.meta = {};
  if (!SITE.works) SITE.works = [];
  if (!SITE.films) SITE.films = [];
  if (!SITE.proc) SITE.proc = [];

  var state = { on: false, dirty: false, saveTimer: null };
  var api = null;           // 由主脚本注入
  var draftLoaded = false;
  var draftDropped = false; // data.js 比草稿新 → 草稿作废
  var dragNode = null;      // 资产拖动排序时记住起点格子

  /* ---------- 草稿 ---------- */
  /* 指纹：用来判断“浏览器里的草稿”和“磁盘上的 data.js”谁更新。
     只要 data.js 被改过（手动改或别处写入），旧草稿就自动作废，避免它盖住文件内容。 */
  function sigOf(o) {
    var s = JSON.stringify(o), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return String(h) + "_" + s.length;
  }
  var FILE_SIG = sigOf({ meta: SITE.meta, works: SITE.works, films: SITE.films, proc: SITE.proc });

  try {
    var raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      var d = JSON.parse(raw);
      if (!d.__sig || d.__sig !== FILE_SIG) {
        /* 老草稿（没有指纹）或指纹对不上 → 一律作废，按 data.js 显示，避免旧草稿把文件内容盖住 */
        localStorage.removeItem(DRAFT_KEY);
        draftDropped = true;
      } else {
        if (d.works && d.works.length !== undefined) SITE.works = d.works;
        if (d.films) SITE.films = d.films;
        if (d.proc) SITE.proc = d.proc;
        if (d.meta) SITE.meta = d.meta;
        draftLoaded = true;
      }
    }
  } catch (e) {}

  function collect() {
    return { meta: readMeta(), works: SITE.works, films: SITE.films, proc: SITE.proc };
  }

  function serialize() {
    return "/* 站点内容数据 —— 可直接手改，也可用页面里的「内容管理」改完自动写回本文件。\n" +
      "   图片与视频路径相对 preview\\ 目录；素材由「连接素材库」直接存进 assets\\。 */\n" +
      "window.SITE_DATA = " + JSON.stringify(collect(), null, 2) + ";\n";
  }

  function saveDraft() {
    try {
      var payload = collect();
      payload.__sig = FILE_SIG;
      localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
      state.dirty = false;
      setState("草稿已存浏览器 · 记得导出 data.js");
    } catch (e) {
      setState("草稿太大存不下，请直接导出 data.js");
    }
  }

  function queueSave() {
    state.dirty = true;
    setState("有未保存的修改");
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      var payload = collect();
      saveDraft();
      /* 连着素材库时，改动直接写回 preview\data.js，不用再手动导出覆盖 */
      if (window.SITE_LIB && window.SITE_LIB.ready) {
        window.SITE_LIB.saveData(serialize()).then(function (okOk) {
          if (okOk) { FILE_SIG = sigOf(payload); saveDraft(); }
        });
      }
    }, 1200);
  }

  /* ---------- 文案 ---------- */
  function readMeta() {
    var meta = {};
    document.querySelectorAll("[data-edit]").forEach(function (el) {
      meta[el.getAttribute("data-edit")] = el.innerHTML.trim();
    });
    /* meta 里没有对应 data-edit 元素的字段（如 statOverride）原样保留，别在保存时丢掉 */
    Object.keys(SITE.meta || {}).forEach(function (k) {
      if (!(k in meta)) meta[k] = SITE.meta[k];
    });
    return meta;
  }

  function applyMeta() {
    var meta = SITE.meta || {};
    Object.keys(meta).forEach(function (k) {
      var el = document.querySelector('[data-edit="' + k + '"]');
      if (el && typeof meta[k] === "string") el.innerHTML = meta[k];
    });
  }

  /* ---------- 工具 ---------- */
  function el(html) {
    var t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstChild;
  }

  function downscale(file, cb) {
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      var max = 1920;
      var w = img.width, h = img.height;
      var k = Math.min(1, max / Math.max(w, h));
      var c = document.createElement("canvas");
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      cb(c.toDataURL("image/jpeg", 0.84));
    };
    img.onerror = function () { URL.revokeObjectURL(url); cb(null); };
    img.src = url;
  }

  function pickFiles(multiple, cb) {
    var inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "image/*";
    inp.multiple = !!multiple;
    inp.addEventListener("change", function () {
      var fs = Array.prototype.slice.call(inp.files || []);
      if (!fs.length) return;
      var out = [], left = fs.length;
      fs.forEach(function (f, i) {
        var base = f.name.replace(/\.[^.]+$/, "");
        downscale(f, function (data) {
          var finish = function (src) {
            out[i] = src ? { name: base, data: src } : null;
            if (--left === 0) cb(out.filter(Boolean));
          };
          if (!data) return finish(null);
          /* 连着素材库 → 图存进 assets\gallery\library\，data.js 里只留相对路径 */
          if (window.SITE_LIB && window.SITE_LIB.ready) {
            window.SITE_LIB.putImage(data, base).then(function (rel) { finish(rel || data); });
          } else finish(data);
        });
      });
    });
    inp.click();
  }

  /* ---------- 弹窗 ---------- */
  function dialog(title, fields, onSubmit) {
    var back = el('<div class="ed-modal"><div class="ed-card"><h4>' + title + '</h4><div class="ed-fields"></div>' +
      '<div class="ed-actions"><button class="ed-cancel">取消</button><button class="ed-ok">确定</button></div></div></div>');
    var box = back.querySelector(".ed-fields");
    fields.forEach(function (f) {
      var wrap = el('<label class="ed-field"><span>' + f.label + '</span></label>');
      var input, extra = null;
      if (f.type === "textarea") {
        input = el('<textarea rows="3"></textarea>');
      } else if (f.type === "select") {
        input = el("<select></select>");
        (f.options || []).forEach(function (o) {
          var op = el('<option value="' + o + '">' + o + "</option>");
          input.appendChild(op);
        });
      } else if (f.type === "file") {
        input = el('<input type="file" accept="image/*">');
      } else if (f.type === "video") {
        input = el('<input type="text">');
        var pickBtn = el('<button type="button" class="ed-pick">📁 选视频入库</button>');
        pickBtn.addEventListener("click", function (e) {
          e.preventDefault();
          if (!window.SITE_LIB) return;
          if (!window.SITE_LIB.ready) {
            toast("先点左下角「连接素材库」，把 10_网站 目录授权一次");
            return;
          }
          window.SITE_LIB.pickVideo(function (rel) {
            if (rel) { input.value = rel; toast("已复制进 assets\\video\\，路径已填好"); }
          });
        });
        extra = pickBtn;
      } else {
        input = el('<input type="text">');
      }
      if (f.type === "file" && f.value != null) input.value = "";
      else input.value = f.value == null ? "" : f.value;
      input.name = f.key;
      if (f.placeholder) input.placeholder = f.placeholder;
      wrap.appendChild(input);
      if (extra) wrap.appendChild(extra);
      box.appendChild(wrap);
    });
    document.body.appendChild(back);
    var ok = back.querySelector(".ed-ok");
    ok.addEventListener("click", function () {
      var data = {};
      box.querySelectorAll("input,textarea,select").forEach(function (i) { data[i.name] = i.value; });
      var fileInput = box.querySelector('input[type=file]');
      var finish = function (src) {
        if (src) data.__image = src;
        back.remove();
        onSubmit(data);
      };
      if (fileInput && fileInput.files && fileInput.files[0]) {
        var f0 = fileInput.files[0];
        downscale(f0, function (dataUrl) {
          if (!dataUrl) return finish(null);
          if (window.SITE_LIB && window.SITE_LIB.ready) {
            window.SITE_LIB.putImage(dataUrl, f0.name.replace(/\.[^.]+$/, "")).then(function (rel) {
              finish(rel || dataUrl);
            });
          } else finish(dataUrl);
        });
      } else finish(null);
    });
    back.querySelector(".ed-cancel").addEventListener("click", function () { back.remove(); });
    back.addEventListener("click", function (e) { if (e.target === back) back.remove(); });
  }

  function setState(txt) {
    var s = document.getElementById("ed-state");
    if (s) s.textContent = txt;
  }

  function toast(msg) {
    var t = el('<div class="ed-toast">' + msg + "</div>");
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add("on"); }, 10);
    setTimeout(function () {
      t.classList.remove("on");
      setTimeout(function () { t.remove(); }, 300);
    }, 2600);
  }

  /* ---------- 卡片装饰 ---------- */
  function addOps(host, items) {
    var ops = el('<div class="ed-ops"></div>');
    items.forEach(function (it) {
      var b = el('<button title="' + it.t + '">' + it.label + "</button>");
      b.addEventListener("click", function (e) {
        e.stopPropagation(); e.preventDefault();
        it.fn();
      });
      ops.appendChild(b);
    });
    host.appendChild(ops);
    return ops;
  }

  function coverCard(host) {
    var cov = el('<div class="ed-cover"></div>');
    host.appendChild(cov);
    return cov;
  }

  /* ---------- 作品 ---------- */
  function decorateWork(node, i) {
    if (!state.on) return;
    node.classList.add("ed-on");
    coverCard(node);
    addOps(node, [
      { label: "↑", t: "上移", fn: function () { move(SITE.works, i, -1); } },
      { label: "↓", t: "下移", fn: function () { move(SITE.works, i, 1); } },
      { label: "改", t: "编辑信息", fn: function () { editWork(i); } },
      { label: "删", t: "删除这一部", fn: function () { delWork(i); } }
    ]);
  }

  function move(arr, i, d) {
    var j = i + d;
    if (j < 0 || j >= arr.length) return;
    var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    refresh(); queueSave();
  }

  function editWork(i) {
    var w = SITE.works[i] || {};
    var v0 = (w.videos && w.videos[0] && w.videos[0].src) || "";
    dialog(i < 0 ? "新增作品" : "编辑作品", [
      { key: "title", label: "中文名", value: w.title || "" },
      { key: "en", label: "英文名", value: w.en || "" },
      { key: "type", label: "类型（用 · 分隔，如 竖屏 · 海外 · 奇幻）", value: w.type || "竖屏 · 海外 · 都市" },
      { key: "spec", label: "画幅 / 时长", value: w.spec || "1080×1920 · 2′00″" },
      { key: "ratio", label: "画幅比例", type: "select", value: w.ratio || "9/16", options: ["9/16", "3/4", "4/3", "16/9"] },
      { key: "logline", label: "一句话故事", type: "textarea", value: w.logline || "" },
      { key: "video", label: "主视频（点下面的按钮，文件会复制进站点素材库）", type: "video", value: v0, placeholder: "assets/video/xxx.mp4" },
      { key: "cover", label: "封面图（不选则保持不变）", type: "file" }
    ], function (d) {
      var target;
      if (i < 0) {
        var id = "P" + String(Date.now()).slice(-4);
        target = { id: id, assets: { costume: [], char: [], scene: [], prop: [] }, cover: "" };
        SITE.works.push(target);
      } else {
        target = SITE.works[i];
      }
      target.title = d.title; target.en = d.en; target.type = d.type;
      target.spec = d.spec; target.ratio = d.ratio; target.logline = d.logline;
      if (d.video) {
        var vs = target.videos || [];
        target.videos = [{ name: (vs[0] && vs[0].name) || "正片", src: d.video }].concat(vs.slice(1));
      }
      if (d.__image) { target.cover = d.__image; delete target.card; }
      if (!target.cover) target.cover = "assets/covers/P09_cover.jpg";
      refresh(); queueSave();
      toast("已更新，记得导出 data.js");
    });
  }

  function delWork(i) {
    if (!confirm("删除《" + (SITE.works[i].title || "这一部") + "》？删掉后可以在 data.js 里找回（不会动磁盘上的图片和视频）。")) return;
    SITE.works.splice(i, 1);
    refresh(); queueSave();
  }

  /* ---------- 过程 / 剪辑 ---------- */
  function decorateProc(node, i) {
    if (!state.on) return;
    node.classList.add("ed-on");
    coverCard(node);
    addOps(node, [
      { label: "改", t: "换图与说明", fn: function () { editProc(i); } },
      { label: "删", t: "删除", fn: function () { SITE.proc.splice(i, 1); refresh(); queueSave(); } }
    ]);
  }

  function editProc(i) {
    var p = SITE.proc[i] || {};
    dialog(i < 0 ? "新增过程图" : "编辑过程图", [
      { key: "cap", label: "说明文字", type: "textarea", value: p.cap || "" },
      { key: "src", label: "图片路径（相对 preview）", value: (p.src || "").indexOf("data:") === 0 ? "" : p.src || "" },
      { key: "file", label: "或选择一张新图（会内嵌进 data.js）", type: "file" }
    ], function (d) {
      var target = i < 0 ? {} : SITE.proc[i];
      target.cap = d.cap;
      if (d.__image) target.src = d.__image;
      else if (d.src) target.src = d.src;
      if (i < 0) { if (!target.src) return toast("还没有图片"); SITE.proc.push(target); }
      refresh(); queueSave();
    });
  }

  function decorateFilm(node, i) {
    if (!state.on) return;
    node.classList.add("ed-on");
    coverCard(node);
    addOps(node, [
      { label: "改", t: "编辑", fn: function () { editFilm(i); } },
      { label: "删", t: "删除", fn: function () { SITE.films.splice(i, 1); refresh(); queueSave(); } }
    ]);
  }

  function editFilm(i) {
    var f = SITE.films[i] || {};
    dialog(i < 0 ? "新增剪辑片" : "编辑剪辑片", [
      { key: "title", label: "标题", value: f.title || "" },
      { key: "meta", label: "副说明（卡片下方那行小字）", value: f.meta || "" },
      { key: "sub", label: "浮层副标题（详情页标题下那行小字）", value: f.sub || "" },
      { key: "hint", label: "浮层提示语（可空，留空用通用那句）", value: f.hint || "" },
      { key: "src", label: "视频（点下面的按钮，文件会复制进站点素材库）", type: "video", value: f.src || "", placeholder: "assets/video/xxx.mp4" },
      { key: "poster", label: "封面图（不选则保持不变）", type: "file" },
      { key: "fps", label: "大卡右下角标注（可空，默认 120FPS）", value: f.fps || "" },
      { key: "feat", label: "是否作为大标题卡（填 1 是 / 空 否）", value: f.feat ? "1" : "" }
    ], function (d) {
      var target = i < 0 ? {} : SITE.films[i];
      target.title = d.title; target.meta = d.meta; target.src = d.src;
      target.sub = d.sub || "";
      target.hint = d.hint || "";
      target.fps = d.fps || "";
      target.feat = d.feat === "1";
      if (d.__image) target.poster = d.__image;
      /* 大标题卡也允许有封面：文字层会压在封面之上（见 index.html renderFilms） */
      if (i < 0) SITE.films.push(target);
      refresh(); queueSave();
    });
  }

  /* ---------- 资产（浮层内） ---------- */
  function decorateAssets() {
    if (!state.on) return;
    var grid = document.getElementById("agrid");
    if (!grid) return;
    var work = api && api.currentWork ? api.currentWork() : null;
    if (!work) return;
    var cat = api.currentCat ? api.currentCat() : "costume";
    var list = (work.assets && work.assets[cat]) || [];

    Array.prototype.slice.call(grid.querySelectorAll(".aitem")).forEach(function (node, i) {
      if (node.classList.contains("ed-add")) return;
      node.classList.add("ed-on");
      if (!node.querySelector(".ed-ops")) addOps(node, [
        { label: "改", t: "改名称", fn: function () {
            var v = prompt("这一张的名称", (list[i] && list[i][1]) || "");
            if (v != null) { list[i][1] = v; api.rerenderAssets(); queueSave(); }
          } },
        { label: "换", t: "换图", fn: function () {
            pickFiles(false, function (arr) {
              if (!arr.length) return;
              list[i][0] = arr[0].data;
              api.rerenderAssets(); queueSave();
            });
          } },
        { label: "删", t: "删除", fn: function () {
            list.splice(i, 1); api.rerenderAssets(); queueSave();
          } }
      ]);

      /* 拖动排序：把一个格子拖到另一个上面即插入到那个位置 */
      if (node.__edDrag) return;
      node.__edDrag = 1;
      node.setAttribute("draggable", "true");
      node.classList.add("ed-draggable");
      node.title = "按住拖动可以调整顺序";
      node.addEventListener("dragstart", function (e) {
        dragNode = node;
        node.classList.add("ed-dragging");
        try {
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(i));
          }
        } catch (err) {}
      });
      node.addEventListener("dragend", function () {
        node.classList.remove("ed-dragging");
        dragNode = null;
        grid.querySelectorAll(".ed-drop").forEach(function (n) { n.classList.remove("ed-drop"); });
      });
      node.addEventListener("dragover", function (e) {
        if (!dragNode || dragNode === node) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        node.classList.add("ed-drop");
      });
      node.addEventListener("dragleave", function () { node.classList.remove("ed-drop"); });
      node.addEventListener("drop", function (e) {
        e.preventDefault();
        e.stopPropagation();
        node.classList.remove("ed-drop");
        var moved = dragNode;
        dragNode = null;
        var nodes = Array.prototype.slice.call(grid.querySelectorAll(".aitem:not(.ed-add)"));
        var from = nodes.indexOf(moved), to = nodes.indexOf(node);
        if (from < 0 || to < 0 || from === to) return;
        var arr = (api.currentWork().assets || {})[api.currentCat()] || list;
        var item = arr.splice(from, 1)[0];
        if (!item) return;
        arr.splice(to, 0, item);
        api.rerenderAssets(); queueSave();
        toast("顺序已调整");
      });
    });

    if (grid.querySelector(".ed-add")) return;
    var plus = el('<div class="aitem ed-add"><b>＋</b><span>添加图片</span></div>');
    plus.addEventListener("click", function (e) {
      e.stopPropagation();
      pickFiles(true, function (arr) {
        arr.forEach(function (a) { list.push([a.data, a.name]); });
        api.rerenderAssets(); queueSave();
      });
    });
    grid.appendChild(plus);
  }

  /* ---------- 刷新 ---------- */
  function refresh() {
    if (!api) return;
    var keep = document.body.style.overflow;
    api.renderAll();
    document.body.style.overflow = keep;
    if (state.on) reattach();
  }

  function reattach() {
    document.querySelectorAll("[data-edit]").forEach(function (el) {
      el.setAttribute("contenteditable", "plaintext-only");
      el.spellcheck = false;
    });
    /* 浮层里跟着当前作品变的字段（简介等）：改完直接写回当前作品 */
    document.querySelectorAll("[data-edit-work]").forEach(function (el) {
      el.setAttribute("contenteditable", "plaintext-only");
      el.spellcheck = false;
      if (el.__edBound) return;
      el.__edBound = 1;
      el.addEventListener("input", function () {
        var w = api && api.currentWork ? api.currentWork() : null;
        if (!w) return;
        w[el.getAttribute("data-edit-work")] = el.textContent.trim();
        queueSave();
      });
    });
    /* 剪辑浮层里跟着当前片子变的字段（副标题 / 提示语） */
    document.querySelectorAll("[data-edit-film]").forEach(function (el) {
      el.setAttribute("contenteditable", "plaintext-only");
      el.spellcheck = false;
    });
  }

  /* ---------- 开关 ---------- */
  function turnOn() {
    state.on = true;
    document.body.classList.add("editing");
    document.getElementById("ed-open").style.display = "none";
    document.getElementById("ed-bar").classList.add("on");
    reattach();
    refresh();
    /* 如果进入编辑模式时作品浮层已经打开，里面那批资产格子也要补上按钮与拖动 */
    if (window.EDITOR) window.EDITOR.sync();
    if (!draftLoaded && draftDropped) toast("检测到 data.js 有更新，浏览器里的旧草稿已作废，现在显示的是文件内容。");
    else if (!draftLoaded) toast("先点左下角「连接素材库」授权一次 10_网站 目录：之后选中的视频会复制进 assets\\video，改动也会自动写回 data.js。");
    draftLoaded = false;
  }

  function turnOff() {
    state.on = false;
    document.body.classList.remove("editing");
    document.querySelectorAll("[data-edit]").forEach(function (el) {
      el.removeAttribute("contenteditable");
    });
    document.querySelectorAll("[data-edit-work]").forEach(function (el) {
      el.removeAttribute("contenteditable");
    });
    document.getElementById("ed-open").style.display = "";
    document.getElementById("ed-bar").classList.remove("on");
    refresh();
  }

  function exportFile() {
    var obj = collect();
    var text = "/* 由页面「内容管理」导出，覆盖 10_网站\\preview\\data.js 即可永久生效 */\n" +
      "window.SITE_DATA = " + JSON.stringify(obj, null, 2) + ";\n";
    var blob = new Blob([text], { type: "text/javascript;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "data.js";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    setState("已导出 data.js · 覆盖到 preview 目录即可");
    saveDraft();
  }

  /* ---------- 启动 ---------- */
  function boot() {
    api = window.SITE_API;
    applyMeta();
    /* 文案恢复完再算一次首屏统计，避免 meta 里的旧数字把自动值盖回去 */
    if (api && api.refreshStats) api.refreshStats();

    document.body.appendChild(el(
      '<button id="ed-open" title="内容管理">⚙ 内容管理</button>'
    ));
    document.body.appendChild(el(
      '<div id="ed-bar"><b>编辑模式</b><span id="ed-state">未保存</span>' +
      '<button data-a="lib" title="授权 10_网站 目录，之后选中的视频会存进 assets\\video">连接素材库</button>' +
      '<button data-a="save">导出 data.js</button>' +
      '<button data-a="reset">还原成文件版</button>' +
      '<button data-a="exit">退出</button></div>'
    ));

    if (window.SITE_LIB) {
      window.SITE_LIB.onChange = function (t) { setState(t); };
      if (window.SITE_LIB.ready) {
        var lb = document.querySelector('#ed-bar button[data-a="lib"]');
        if (lb) { lb.textContent = "素材库已连接"; lb.classList.add("on"); }
      }
    }

    document.getElementById("ed-open").addEventListener("click", turnOn);
    document.getElementById("ed-bar").addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b) return;
      var a = b.getAttribute("data-a");
      if (a === "save") exportFile();
      if (a === "exit") turnOff();
      if (a === "lib") {
        if (!window.SITE_LIB) return;
        if (window.SITE_LIB.ready) {
          if (!confirm("断开素材库？断开后新加的素材不会自动存进 assets，改动也不会自动写 data.js。")) return;
          window.SITE_LIB.disconnect();
          b.textContent = "连接素材库";
          b.classList.remove("on");
          return;
        }
        window.SITE_LIB.connect().then(function (okOk) {
          if (okOk) { b.textContent = "素材库已连接"; b.classList.add("on"); }
        });
      }
      if (a === "reset") {
        if (!confirm("放弃浏览器里的草稿，回到 data.js 里的内容？")) return;
        localStorage.removeItem(DRAFT_KEY);
        location.reload();
      }
    });

    document.addEventListener("input", function (e) {
      var t = e.target;
      if (!t || !t.hasAttribute) return;
      if (t.hasAttribute("data-edit")) queueSave();
      /* 浮层里跟着当前剪辑片变的字段（副标题 / 提示语） */
      if (t.hasAttribute("data-edit-film")) {
        var f = api && api.currentFilm ? api.currentFilm() : null;
        var k = t.getAttribute("data-edit-film");
        if (f && k) { f[k] = t.textContent.trim(); queueSave(); }
      }
    });

    document.addEventListener("click", function (e) {
      if (state.on && e.target.closest && e.target.closest(".brand")) e.preventDefault();
    }, true);

    if (window.MutationObserver) {
      var mo = new MutationObserver(function () { if (state.on) decorateAssets(); });
      ["agrid", "sheet"].forEach(function (id) {
        var n = document.getElementById(id);
        if (n) mo.observe(n, { childList: true, subtree: false });
      });
    }
  }

  window.EDITOR = {
    decorateWork: decorateWork,
    decorateProc: decorateProc,
    decorateFilm: decorateFilm,
    /* 每个网格渲染完都会回调：资产格走 decorateAssets，其余三类补一个「＋ 添加」格 */
    afterGrid: function (host, type) {
      if (!state.on) return;
      if (type === "asset" || !type) return decorateAssets();
      if (!host) return;
      if (host.querySelector(".ed-add-tile")) return;
      var map = {
        work: ["添加作品", function () { editWork(-1); }],
        proc: ["添加过程图", function () { editProc(-1); }],
        film: ["添加剪辑片", function () { editFilm(-1); }]
      };
      var m = map[type];
      if (!m) return;
      var tile = el('<div class="ed-add-tile ' + type + '"><b>＋</b><span>' + m[0] + "</span></div>");
      tile.addEventListener("click", function (e) {
        e.stopPropagation(); e.preventDefault();
        m[1]();
      });
      host.appendChild(tile);

      /* 作品被删空时，首屏画廊里也放一个「＋ 添加作品」，否则页面是空的无处可点 */
      if (type === "work") {
        var st = document.getElementById("stage");
        if (st) {
          var old = st.querySelector(".ed-add-tile");
          if (old) old.remove();
          if (!st.querySelector(".card")) {
            var g = el('<div class="ed-add-tile work hero-add"><b>＋</b><span>添加作品</span></div>');
            g.addEventListener("click", function (e) {
              e.stopPropagation(); e.preventDefault();
              editWork(-1);
            });
            st.appendChild(g);
          }
        }
      }
    },
    sync: function () {
      if (!state.on) return;
      reattach();
      decorateAssets();
      ["grid", "procGrid", "filmGrid"].forEach(function (id) {
        var n = document.getElementById(id);
        if (n) window.EDITOR.afterGrid(n, id === "grid" ? "work" : id === "procGrid" ? "proc" : "film");
      });
    },
    isOn: function () { return state.on; }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();