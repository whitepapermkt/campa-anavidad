/* Lista de personas desde un archivo (Excel .xlsx, CSV o TSV), para /qr y /miranda-enviar.
   Se lee en el navegador: el archivo no se sube a ningún lado. Llena la caja de "Personas" con
   "Nombre, correo" por renglón para que el equipo la revise antes de generar o enviar.
   Columnas: la de correo es la que tiene más correos; el nombre sale del encabezado ("Nombre",
   "Nombre completo", "Apellido"…) o, sin encabezado, de la primera columna con texto. */
(function () {
  "use strict";
  var RE_CORREO = /[^\s@<>"',;:]+@[^\s@<>"',;]+\.[a-z]{2,}/i;
  var JSZIP = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";

  function norm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim(); }
  function limpio(s) { return String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim(); }

  // ---- CSV / TSV
  function decodificar(buf) { // Excel en Windows guarda CSV en Windows-1252; si no es UTF-8 válido, se lee así
    try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); }
    catch (e) { return new TextDecoder("windows-1252").decode(buf); }
  }
  function separador(texto) { // Excel en español usa punto y coma
    var lineas = texto.split(/\r?\n/).filter(function (l) { return l.trim(); }).slice(0, 5), mejor = ",", max = -1;
    ["\t", ";", ","].forEach(function (s) {
      var n = lineas.reduce(function (a, l) { return a + l.split(s).length - 1; }, 0);
      if (n > max) { max = n; mejor = s; }
    });
    return mejor;
  }
  function leerCsv(texto) {
    texto = texto.replace(/^﻿/, "");
    var sep = separador(texto), filas = [], fila = [], celda = "", comillas = false, n = 1;
    for (var i = 0; i < texto.length; i++) {
      var ch = texto[i];
      if (comillas) {
        if (ch === '"') { if (texto[i + 1] === '"') { celda += '"'; i++; } else comillas = false; }
        else celda += ch;
      } else if (ch === '"') comillas = true;
      else if (ch === sep) { fila.push(celda); celda = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && texto[i + 1] === "\n") i++;
        fila.push(celda); filas.push({ n: n++, celdas: fila }); fila = []; celda = "";
      } else celda += ch;
    }
    if (celda || fila.length) { fila.push(celda); filas.push({ n: n, celdas: fila }); }
    return filas;
  }

  // ---- XLSX (es un zip con XML): primera hoja del libro
  function cargarJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    return new Promise(function (ok, mal) {
      var s = document.createElement("script"); s.src = JSZIP;
      s.onload = function () { ok(window.JSZip); };
      s.onerror = function () { mal(new Error("No se pudo cargar el lector de Excel. Revisa tu conexión o usa un CSV.")); };
      document.head.appendChild(s);
    });
  }
  function xml(s) { return new DOMParser().parseFromString(s, "application/xml"); }
  function hijos(el, nombre) { return Array.prototype.slice.call(el.getElementsByTagName(nombre)); }
  function columna(ref) { // "C12" → 2
    var m = /^([A-Z]+)/.exec(ref || ""), n = 0;
    if (!m) return -1;
    for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }
  function textoRico(el) { // <t> directos o dentro de <r>; sin la fonética (<rPh>)
    return hijos(el, "t").filter(function (t) { var p = t.parentNode.localName; return p === "si" || p === "r" || p === "is"; })
      .map(function (t) { return t.textContent; }).join("");
  }
  function leerXlsx(buf) {
    return cargarJSZip().then(function (JSZip) { return JSZip.loadAsync(buf); }).then(function (zip) {
      function txt(p) { var f = zip.file(p); return f ? f.async("string") : Promise.resolve(""); }
      return Promise.all([txt("xl/workbook.xml"), txt("xl/_rels/workbook.xml.rels"), txt("xl/sharedStrings.xml")]).then(function (r) {
        var ruta = "xl/worksheets/sheet1.xml";
        if (r[0]) {
          var hoja = hijos(xml(r[0]), "sheet")[0], rid = hoja && (hoja.getAttribute("r:id") || hoja.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id"));
          if (rid && r[1]) hijos(xml(r[1]), "Relationship").forEach(function (rel) {
            if (rel.getAttribute("Id") === rid) { var t = rel.getAttribute("Target"); ruta = t.charAt(0) === "/" ? t.slice(1) : "xl/" + t.replace(/^\.\//, ""); }
          });
        }
        var compartidos = r[2] ? hijos(xml(r[2]), "si").map(textoRico) : [];
        return txt(ruta).then(function (s) {
          if (!s) throw new Error("No encontramos la hoja en ese Excel.");
          return hijos(xml(s), "row").map(function (row, i) {
            var celdas = [];
            hijos(row, "c").forEach(function (c) {
              var col = columna(c.getAttribute("r")); if (col < 0) col = celdas.length;
              var t = c.getAttribute("t"), v = c.getElementsByTagName("v")[0], val = v ? v.textContent : "";
              if (t === "s") val = compartidos[Number(val)] || "";
              else if (t === "inlineStr") val = textoRico(c.getElementsByTagName("is")[0] || c);
              celdas[col] = val;
            });
            for (var k = 0; k < celdas.length; k++) if (celdas[k] == null) celdas[k] = "";
            return { n: Number(row.getAttribute("r")) || i + 1, celdas: celdas };
          });
        });
      });
    });
  }

  // ---- De filas a "Nombre, correo"
  function aLista(filas) {
    filas = filas.map(function (f) { return { n: f.n, celdas: f.celdas.map(limpio) }; })
      .filter(function (f) { return f.celdas.some(Boolean); });
    var ncol = filas.reduce(function (m, f) { return Math.max(m, f.celdas.length); }, 0), cuenta = [];
    for (var c = 0; c < ncol; c++) cuenta[c] = filas.filter(function (f) { return RE_CORREO.test(f.celdas[c] || ""); }).length;
    var cCorreo = cuenta.indexOf(Math.max.apply(null, cuenta.concat(0)));
    if (cCorreo < 0 || !cuenta[cCorreo]) throw new Error("No encontramos correos en ese archivo.");

    // Encabezado: el último renglón antes del primer correo que tenga títulos ("Nombre", "Correo"…).
    // Lo de arriba son títulos; lo de abajo son personas (si les falta el correo, se avisa).
    var primero = 0; while (!RE_CORREO.test(filas[primero].celdas[cCorreo] || "")) primero++;
    var h = -1;
    for (var j = primero - 1; j >= 0 && h < 0; j--)
      if (filas[j].celdas.some(function (x) { return /^(correo|e-?mail|mail|nombre|name|apellido|first name|last name)/.test(norm(x)); })) h = j;
    var enc = h >= 0 ? filas[h].celdas.map(norm) : null, datos = filas.slice(h >= 0 ? h + 1 : primero);
    var cols = [], nombres = [];
    if (enc) {
      var completo = enc.findIndex(function (h) { return /^(nombre completo|nombre y apellidos?|full name|name|contacto|invitado|persona)$/.test(h); });
      var nombre = enc.findIndex(function (h) { return /^(nombres?|first name|primer nombre)$/.test(h) || (/^nombre/.test(h) && !/empresa|compan|usuario|puesto|cargo|correo/.test(h)); });
      var apellidos = enc.map(function (h, i) { return /apellido|last name|surname/.test(h) ? i : -1; }).filter(function (i) { return i >= 0; });
      if (completo >= 0) cols = [completo]; else if (nombre >= 0) cols = [nombre].concat(apellidos);
      nombres = cols.map(function (i) { return filas[h].celdas[i]; });
    }
    if (!cols.length) { // sin encabezado: la primera columna con texto que no es correo
      for (var k = 0; k < ncol && !cols.length; k++) {
        if (k === cCorreo) continue;
        var conTexto = datos.filter(function (f) { var v = f.celdas[k] || ""; return v && !RE_CORREO.test(v) && /[a-záéíóúñü]/i.test(v); }).length;
        if (conTexto >= datos.length / 2) cols = [k];
      }
      nombres = cols.map(function (i) { return "columna " + String.fromCharCode(65 + i); });
    }

    var lineas = [], sinCorreo = [];
    datos.forEach(function (f) {
      var m = (f.celdas[cCorreo] || "").match(RE_CORREO);
      if (!m) { sinCorreo.push(f.n); return; }
      var nom = cols.map(function (i) { return f.celdas[i] || ""; }).join(" ").replace(/[<>,;\t]+/g, " ").replace(/\s+/g, " ").trim();
      lineas.push((nom ? nom + ", " : "") + m[0].toLowerCase());
    });
    var colCorreo = enc && filas[h].celdas[cCorreo] ? filas[h].celdas[cCorreo] : "columna " + String.fromCharCode(65 + cCorreo);
    return { lineas: lineas, sinCorreo: sinCorreo, columnas: (nombres.length ? nombres.join(" + ") : "sin nombre") + " y " + colCorreo };
  }

  function leer(file) {
    var nombre = (file && file.name || "").toLowerCase();
    if (/\.(xls|numbers|ods)$/.test(nombre))
      return Promise.reject(new Error("Ese formato no se puede leer aquí. Guárdalo como Excel (.xlsx) o CSV e inténtalo otra vez."));
    return file.arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf.slice(0, 4));
      var esZip = b[0] === 0x50 && b[1] === 0x4b; // "PK": .xlsx
      if (esZip) return leerXlsx(buf);
      if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error("Ese archivo es de Excel antiguo (.xls). Guárdalo como .xlsx o CSV e inténtalo otra vez.");
      return leerCsv(decodificar(buf));
    }).then(aLista);
  }

  // Conecta el botón, el arrastre a la caja y el texto de ayuda
  function conectar(o) {
    function cargar(file) {
      if (!file) return;
      o.aviso.hidden = false; o.aviso.classList.remove("err"); o.aviso.textContent = "Leyendo " + file.name + "…";
      leer(file).then(function (r) {
        o.caja.value = r.lineas.join("\n");
        o.caja.dispatchEvent(new Event("input"));
        var t = "De " + file.name + (r.lineas.length === 1 ? " salió 1 persona" : " salieron " + r.lineas.length + " personas") + " (" + r.columnas + "). Revisa la lista antes de seguir.";
        if (r.sinCorreo.length) t += " " + (r.sinCorreo.length === 1 ? "La fila " + r.sinCorreo[0] + " no tiene correo y no se cargó." :
          "Las filas " + r.sinCorreo.slice(0, 6).join(", ") + (r.sinCorreo.length > 6 ? " y " + (r.sinCorreo.length - 6) + " más" : "") + " no tienen correo y no se cargaron.");
        o.aviso.textContent = t;
      }, function (e) { o.aviso.textContent = e.message; o.aviso.classList.add("err"); });
    }
    o.boton.addEventListener("click", function () { o.input.value = ""; o.input.click(); });
    o.input.addEventListener("change", function () { cargar(o.input.files[0]); });
    o.caja.addEventListener("dragover", function (e) { if (e.dataTransfer && [].indexOf.call(e.dataTransfer.types, "Files") >= 0) { e.preventDefault(); o.caja.classList.add("drop"); } });
    o.caja.addEventListener("dragleave", function () { o.caja.classList.remove("drop"); });
    o.caja.addEventListener("drop", function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault(); o.caja.classList.remove("drop"); cargar(e.dataTransfer.files[0]);
    });
  }

  window.ListaArchivo = { leer: leer, conectar: conectar };
})();
