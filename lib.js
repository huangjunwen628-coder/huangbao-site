/* 站点素材库（SITE_LIB）
   作用：让页面直接把文件写进站点自己的目录，而不是只记一条路径字符串。
        · 选中的视频 → 复制进 10_网站\assets\video\，页面里只存 assets/video/xxx.mp4
        · 选中的图片 → 复制进 10_网站\assets\gallery\library\，不再把 base64 塞进 data.js
        · 编辑时的改动 → 自动写回 10_网站\preview\data.js
   依赖：Chrome 的 File System Access API（file:// 打开也支持，需要手动点一次按钮授权）。
   权限只在本次会话内有效，刷新页面后要再点一次「连接素材库」。 */
(function () {
  "use strict";

  var LIB = {
    root: null, preview: null, assets: null,
    ready: false,
    onChange: null,
    _busy: false
  };

  function status(t) {
    LIB.text = t;
    if (LIB.onChange) { try { LIB.onChange(t); } catch (e) {} }
  }

  function supported() {
    return !!(window.showDirectoryPicker && window.isSecureContext);
  }

  /* ---------- 连接 10_网站 目录 ---------- */
  LIB.connect = async function () {
    if (!supported()) {
      status("这个浏览器不支持直接写文件夹，请用「素材入库.bat」把文件拖进去");
      return false;
    }
    var dir;
    try {
      dir = await window.showDirectoryPicker({ id: "site_lib", mode: "readwrite" });
    } catch (e) {
      if (e && e.name === "AbortError") return false;
      status("打不开文件夹选择器：" + ((e && e.message) || e));
      return false;
    }
    var pv, as;
    try {
      pv = await dir.getDirectoryHandle("preview");
      await pv.getFileHandle("data.js");
      as = await dir.getDirectoryHandle("assets");
    } catch (e) {
      status("请选「10_网站」这一层（里面应该有 preview 和 assets 两个文件夹）");
      return false;
    }
    LIB.root = dir; LIB.preview = pv; LIB.assets = as; LIB.ready = true;
    status("素材库已连接 · 改动自动写入 data.js");
    return true;
  };

  LIB.disconnect = function () {
    LIB.root = LIB.preview = LIB.assets = null;
    LIB.ready = false;
    status("未连接素材库");
  };

  /* ---------- 工具 ---------- */
  function safeName(name) {
    return String(name || "file")
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, "_");
  }

  async function uniqueName(dir, name) {
    var m = /^(.*?)(\.[^.]+)?$/.exec(name);
    var base = m[1], ext = m[2] || "";
    var cand = name, i = 1;
    for (;;) {
      try {
        await dir.getFileHandle(cand);
        i++;
        cand = base + "_" + i + ext;
      } catch (e) {
        return cand;
      }
    }
  }

  function dataURLtoBlob(u) {
    var m = /^data:([^;,]+)?(;base64)?,(.*)$/.exec(u);
    if (!m) return null;
    var bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
    var len = bin.length, buf = new Uint8Array(len);
    for (var i = 0; i < len; i++) buf[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: m[1] || "image/jpeg" });
  }

  /* ---------- 视频入库 ---------- */
  /* 注意：必须在点击事件的同步阶段就打开文件选择框，所以这里不 await 任何东西 */
  LIB.pickVideo = function (cb) {
    if (!LIB.ready) {
      status("先点一下「连接素材库」，把 10_网站 目录授权给我");
      if (cb) cb(null);
      return;
    }
    var inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "video/*,.mp4,.mov,.m4v,.webm,.mkv";
    inp.addEventListener("change", async function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      try {
        status("正在入库 " + f.name + " …");
        var vdir = await LIB.assets.getDirectoryHandle("video", { create: true });
        var name = await uniqueName(vdir, safeName(f.name));
        var fh = await vdir.getFileHandle(name, { create: true });
        var w = await fh.createWritable();
        await w.write(f);
        await w.close();
        var rel = "assets/video/" + name;
        status("已入库 " + name + "（" + (f.size / 1048576).toFixed(1) + "MB）");
        if (cb) cb(rel);
      } catch (e) {
        status("入库失败：" + ((e && e.message) || e));
        if (cb) cb(null);
      }
    });
    inp.click();
  };

  /* ---------- 图片入库 ---------- */
  /* 传入压缩后的 dataURL，写进 assets/gallery/library/，返回相对路径 */
  LIB.putImage = async function (dataURL, hint) {
    if (!LIB.ready) return null;
    var blob = dataURLtoBlob(dataURL);
    if (!blob) return null;
    try {
      var gdir = await LIB.assets.getDirectoryHandle("gallery", { create: true });
      var ldir = await gdir.getDirectoryHandle("library", { create: true });
      var name = safeName(hint || "img") + "_" + Date.now().toString(36) + ".jpg";
      var fh = await ldir.getFileHandle(name, { create: true });
      var w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      return "assets/gallery/library/" + name;
    } catch (e) {
      status("图片入库失败，改用内嵌：" + ((e && e.message) || e));
      return null;
    }
  };

  /* ---------- 把内容写回 data.js ---------- */
  LIB.saveData = async function (text) {
    if (!LIB.ready) return false;
    if (LIB._busy) { LIB._pending = text; return false; }
    LIB._busy = true;
    try {
      var fh = await LIB.preview.getFileHandle("data.js", { create: false });
      var w = await fh.createWritable();
      await w.write(text);
      await w.close();
      var d = new Date();
      status("已写入 data.js · " +
        ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2));
      return true;
    } catch (e) {
      status("写 data.js 失败：" + ((e && e.message) || e));
      return false;
    } finally {
      LIB._busy = false;
      if (LIB._pending) { var p = LIB._pending; LIB._pending = null; LIB.saveData(p); }
    }
  };

  LIB.supported = supported;
  LIB.status = "";
  window.SITE_LIB = LIB;
})();