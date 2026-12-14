/*
  Área da equipe (versão online do painel de certificados e do robô de notas).
  - Login com e-mail e senha pelo Supabase Auth (sem biblioteca externa); botão do Google pronto, desligado (GOOGLE_LIGADO).
    Contas criadas pelo administrador no Supabase (Authentication > Users > Add user); só os e-mails de EMAILS_OK (e do SQL 11).
  - Define window.PAINEL_API: o painel.js (o mesmo do computador) chama /api/... e aqui
    cada chamada vira uma consulta ao banco. As permissões valem NO BANCO (RLS):
    esconder botões aqui é só conforto.
  - O robô e os certificados continuam no computador do escritório; o que se muda aqui
    vira um "pedido" que o computador executa em alguns minutos.
*/
(function () {
  "use strict";

  if (window.top !== window.self) { document.documentElement.textContent = ""; return; } // não abrir dentro de outro site

  var URL_BASE = (document.querySelector('meta[name="supabase-url"]') || {}).content || "";
  var CHAVE = (document.querySelector('meta[name="supabase-key"]') || {}).content || "";
  var CHAVE_SESSAO = "staff-equipe-sessao";
  var SESSAO = null, PAPEL = null, ULTIMO_ROBO = null;
  var liberar, PRONTO = new Promise(function (r) { liberar = r; });
  var $ = function (id) { return document.getElementById(id); };
  window.PAINEL_INTERVALO_ROBO = 30000;

  // ------------------------------------------------------------ utilidades
  function erroTraduzido(msg, codigo) {
    var m = String(msg || "").toLowerCase();
    if (m.indexOf("invalid login") >= 0) return "E-mail ou senha incorretos.";
    if (m.indexOf("email not confirmed") >= 0) return "Confirme o seu e-mail pelo link que enviamos antes de entrar.";
    if (m.indexOf("already registered") >= 0 || m.indexOf("already been registered") >= 0) return "Este e-mail já tem cadastro. Use Entrar ou Esqueci a senha.";
    if (m.indexOf("rate limit") >= 0 || m.indexOf("security purposes") >= 0 || codigo === 429) return "Muitas tentativas seguidas. Espere alguns minutos e tente de novo.";
    if (m.indexOf("password") >= 0 && (m.indexOf("least") >= 0 || m.indexOf("weak") >= 0 || m.indexOf("characters") >= 0)) return "Senha fraca: use pelo menos 8 caracteres, com letras e números.";
    if (m.indexOf("same_password") >= 0 || m.indexOf("different from the old") >= 0) return "A nova senha precisa ser diferente da anterior.";
    if (m.indexOf("expired") >= 0 || m.indexOf("invalid") >= 0 && m.indexOf("token") >= 0) return "O link expirou. Peça outro em \"Esqueci a senha\".";
    if (m.indexOf("row-level security") >= 0 || codigo === 403) return "Você não tem permissão para fazer isso.";
    if (m.indexOf("violates check constraint") >= 0) return "Algum campo está fora do formato aceito. Confira e tente de novo.";
    return msg || "não foi possível falar com o servidor";
  }

  function chamar(caminho, op) {
    op = op || {};
    var h = { apikey: CHAVE, "Content-Type": "application/json" };
    if (op.token) h.Authorization = "Bearer " + op.token;
    if (op.prefer) h.Prefer = op.prefer;
    return fetch(URL_BASE + caminho, { method: op.metodo || "GET", headers: h, body: op.corpo === undefined ? undefined : JSON.stringify(op.corpo) })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = null;
          try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
          if (!r.ok) {
            var msg = j && (j.msg || j.message || j.error_description || j.error) || ("erro " + r.status);
            var e = new Error(erroTraduzido(msg, r.status));
            e.status = r.status;
            throw e;
          }
          return j;
        });
      }, function () { throw new Error("sem conexão com a internet"); });
  }

  // ------------------------------------------------------------ sessão
  function guardarSessao(s) {
    SESSAO = s;
    try {
      if (s) localStorage.setItem(CHAVE_SESSAO, JSON.stringify(s));
      else localStorage.removeItem(CHAVE_SESSAO);
    } catch (e) { /* navegador sem armazenamento: vale só nesta aba */ }
  }

  function sessaoDe(j) {
    return {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: j.expires_at || (Math.floor(Date.now() / 1000) + (Number(j.expires_in) || 3600)),
      email: (j.user && j.user.email) || (SESSAO && SESSAO.email) || ""
    };
  }

  function renovar() {
    if (!SESSAO || !SESSAO.refresh_token) return Promise.reject(new Error("entre de novo"));
    return chamar("/auth/v1/token?grant_type=refresh_token", { metodo: "POST", corpo: { refresh_token: SESSAO.refresh_token } })
      .then(function (j) { guardarSessao(sessaoDe(j)); }, function (e) {
        if (e.status === 400 || e.status === 401) { guardarSessao(null); mostrarTela("login"); erroLogin("Sua sessão expirou. Entre de novo."); }
        throw e;
      });
  }

  function token() {
    if (!SESSAO) return Promise.reject(new Error("entre de novo"));
    if (SESSAO.expires_at - 60 > Date.now() / 1000) return Promise.resolve(SESSAO.access_token);
    return renovar().then(function () { return SESSAO.access_token; });
  }

  function rest(metodo, caminho, corpo, prefer) {
    return token().then(function (t) {
      return chamar("/rest/v1/" + caminho, { metodo: metodo, corpo: corpo, prefer: prefer, token: t });
    }).catch(function (e) {
      if (e.status !== 401) throw e;
      return renovar().then(function () { return chamar("/rest/v1/" + caminho, { metodo: metodo, corpo: corpo, prefer: prefer, token: SESSAO.access_token }); });
    });
  }

  // ------------------------------------------------------------ telas de acesso
  var TELAS = ["login", "trocar", "sem-acesso", "carregando"];
  var ATENDIMENTO = "atendimento@staffassessoria.com";
  function emailOk(e) { return /^[a-z0-9._%+-]+@staffassessoria\.com$/.test(String(e || "").toLowerCase()); }
  var GOOGLE_LIGADO = false;   // mudar para true depois de ligar o Google no Supabase (aí o botão aparece)
  function mostrarTela(qual) {
    document.body.classList.toggle("sem-login", qual !== "app");
    TELAS.forEach(function (t) { $("tela-" + t).hidden = t !== qual; });
    $("acesso").hidden = qual === "app";
    var foco = document.querySelector("#tela-" + qual + " input, #tela-" + qual + " button");
    if (foco && qual !== "carregando") foco.focus();
  }
  function msg(id, texto, ok) {
    var e = $(id);
    e.textContent = texto || "";
    e.hidden = !texto;
    e.className = ok ? "acesso-ok" : "aviso-erro";
  }
  function erroLogin(t) { msg("login-msg", t); }
  function ocupado(form, sim) {
    Array.prototype.forEach.call(form.querySelectorAll("button, input"), function (b) { b.disabled = !!sim; });
  }

  function entrarNoPainel() {
    mostrarTela("carregando");
    // senha provisória (convite ou "gerar nova senha"): primeiro a pessoa cria a senha dela
    return token().then(function (t) { return chamar("/auth/v1/user", { token: t }); }).then(function (u) {
      if (u && u.user_metadata && u.user_metadata.trocar_senha === true) { mostrarTela("trocar"); return "trocar"; }
      return rest("POST", "rpc/meu_papel", {});
    }).then(function (papel) {
      if (papel === "trocar") return;
      PAPEL = papel || null;
      if (!PAPEL || PAPEL === "robo" || !emailOk(SESSAO.email)) {
        $("sem-acesso-email").textContent = SESSAO.email;
        mostrarTela("sem-acesso");
        return;
      }
      $("usuario-nome").textContent = SESSAO.email;
      $("usuario").hidden = false;
      document.body.classList.toggle("modo-leitura", PAPEL === "leitor");
      document.body.classList.toggle("modo-editor", PAPEL === "editor");
      $("tab-equipe").hidden = PAPEL !== "admin";
      rest("GET", "equipe?select=nome&email=eq." + encodeURIComponent(SESSAO.email)).then(function (l) {
        if (l && l[0] && l[0].nome) window.PAINEL_USUARIO = l[0].nome;
      }).catch(function () {});
      mostrarTela("app");
      liberar();
    }).catch(function (e) {
      if (!SESSAO) return;
      mostrarTela("login");
      erroLogin("Não foi possível abrir o painel: " + e.message + ".");
    });
  }

  function enderecoVolta() { return location.origin + location.pathname; }

  // entrar: 1º o e-mail (Continuar), depois a senha — no estilo dos sistemas de mercado
  function passoEmail() {
    $("passo-senha").hidden = true;
    $("campo-email").hidden = false;
    $("login-senha").value = "";
    $("login-botao").innerHTML = 'Continuar <span aria-hidden="true">▸</span>';
    erroLogin("");
    $("login-email").focus();
  }
  $("login-trocar").addEventListener("click", passoEmail);
  $("form-login").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var f = this, email = $("login-email").value.trim().toLowerCase();
    if ($("passo-senha").hidden) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { erroLogin("Digite um e-mail válido."); return; }
      if (!emailOk(email)) { erroLogin("Use o seu e-mail @staffassessoria.com."); return; }
      erroLogin("");
      $("login-email").value = email;
      $("login-quem").textContent = email;
      $("campo-email").hidden = true;
      $("passo-senha").hidden = false;
      $("login-botao").textContent = "Entrar";
      $("login-senha").focus();
      return;
    }
    var senha = $("login-senha").value;
    if (!senha) { erroLogin("Digite a senha."); return; }
    erroLogin("");
    ocupado(f, true);
    chamar("/auth/v1/token?grant_type=password", { metodo: "POST", corpo: { email: email, password: senha } })
      .then(function (j) { $("login-senha").value = ""; guardarSessao(sessaoDe(j)); return entrarNoPainel(); })
      .catch(function (e) { erroLogin(e.message); })
      .then(function () { ocupado(f, false); });
  });

  // botão do Google (fica escondido até GOOGLE_LIGADO = true)
  $("bloco-google").hidden = !GOOGLE_LIGADO;
  $("btn-google").addEventListener("click", function () {
    erroLogin("");
    location.assign(URL_BASE + "/auth/v1/authorize?provider=google&redirect_to=" + encodeURIComponent(enderecoVolta()));
  });

  function sair() {
    var t = SESSAO && SESSAO.access_token;
    guardarSessao(null);
    var fim = function () { location.replace(enderecoVolta()); };
    if (!t) return fim();
    chamar("/auth/v1/logout", { metodo: "POST", token: t }).then(fim, fim);
  }
  $("btn-sair").addEventListener("click", sair);
  $("trocar-sair").addEventListener("click", sair);

  // trocar a senha provisória pela senha da pessoa
  $("form-trocar").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var f = this, s1 = $("tr-senha").value, s2 = $("tr-senha2").value;
    var erro = s1.length < 10 || !/[a-zA-Z]/.test(s1) || !/[0-9]/.test(s1) ? "A senha precisa ter pelo menos 10 caracteres, com letras e números."
      : s1 !== s2 ? "As duas senhas não são iguais." : "";
    msg("trocar-msg", erro);
    if (erro) return;
    ocupado(f, true);
    token().then(function (t) {
      return chamar("/auth/v1/user", { metodo: "PUT", token: t, corpo: { password: s1, data: { trocar_senha: false } } });
    }).then(function () {
      $("tr-senha").value = ""; $("tr-senha2").value = "";
      return entrarNoPainel();
    }).catch(function (e) { msg("trocar-msg", e.message.charAt(0).toUpperCase() + e.message.slice(1) + "."); })
      .then(function () { ocupado(f, false); });
  });
  $("sem-acesso-sair").addEventListener("click", sair);

  // ------------------------------------------------------------ validação (igual ao servidor.py)
  var TIPOS = ["e-CNPJ A1", "e-CNPJ A3", "e-CPF A1", "e-CPF A3", "Outro"];
  var ACOMP = ["", "avisado", "renovando", "nao_renova", "sem_certificado"];
  function digitos(s) { return String(s || "").replace(/\D/g, ""); }
  function texto(v, max) { return String(v || "").replace(/\r/g, " ").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trim().slice(0, max); }
  function dataIso(v) {
    v = String(v || "").trim();
    if (!v) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v + "T00:00:00Z"))) throw new Error("data inválida: use o calendário do campo");
    return v;
  }
  function mascararDoc(s) {
    s = String(s || "").trim();
    var d = digitos(s);
    if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
    if (d.length === 11) return "***." + d.slice(3, 6) + "." + d.slice(6, 9) + "-**";
    if (/^\*\*\*\.\d{3}\.\d{3}-\*\*$/.test(s)) return s;
    return "";
  }
  function novoId() {
    var b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }
  function sanear(item) {
    if (!item || typeof item !== "object") throw new Error("pedido inválido");
    var id = /^[a-f0-9]{16}$/.test(String(item.id || "")) ? item.id : novoId();
    var email = texto(item.email, 120);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("e-mail do cliente inválido");
    var whats = digitos(item.whatsapp).slice(0, 13);
    if (whats && (whats.length === 10 || whats.length === 11)) whats = "55" + whats;
    if (whats && whats.length < 12) throw new Error("WhatsApp do cliente incompleto (DDD + número)");
    var out = {
      id: id,
      cliente: texto(item.cliente, 150),
      codigo: digitos(item.codigo).slice(0, 10),
      tipo: TIPOS.indexOf(item.tipo) >= 0 ? item.tipo : "Outro",
      titular: texto(item.titular, 150),
      documento: mascararDoc(item.documento),
      ac: texto(item.ac, 100),
      emitido_em: dataIso(item.emitido_em),
      vence_em: dataIso(item.vence_em),
      responsavel: texto(item.responsavel, 60),
      whatsapp: whats,
      email: email,
      acompanhamento: ACOMP.indexOf(item.acompanhamento) >= 0 ? item.acompanhamento : "",
      avisado_em: dataIso(item.avisado_em),
      obs: texto(item.obs, 400),
      excluido: false
    };
    if (!out.cliente) throw new Error("informe o cliente");
    if (!out.vence_em && out.acompanhamento !== "sem_certificado") throw new Error("informe a data de vencimento (ou marque 'Sem certificado – precisa emitir')");
    return out;
  }
  function paraPainel(r) {
    var c = {};
    Object.keys(r).forEach(function (k) { c[k] = r[k] === null ? "" : r[k]; });
    return c;
  }
  function hoje() {
    var d = new Date();
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }
  function dataHora(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "";
    return ("0" + d.getDate()).slice(-2) + "/" + ("0" + (d.getMonth() + 1)).slice(-2) + " às " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }
  // ---------- envio do .pfx + senha CIFRADO no navegador (só o computador do escritório abre)
  function b64ParaBytes(b64) {
    var bin = atob(b64), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function bytesParaB64(buf) {
    var u = new Uint8Array(buf), s = "";
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }
  function cifrarParaComputador(chavePub, obj) {
    var conteudo = new TextEncoder().encode(JSON.stringify(obj));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return Promise.all([
      crypto.subtle.importKey("spki", b64ParaBytes(chavePub), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]),
      crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"])
    ]).then(function (k) {
      return Promise.all([
        crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, k[1], conteudo),
        crypto.subtle.exportKey("raw", k[1]).then(function (bruta) { return crypto.subtle.encrypt({ name: "RSA-OAEP" }, k[0], bruta); })
      ]);
    }).then(function (r) {
      conteudo = null;
      return { v: 1, iv: bytesParaB64(iv), c: bytesParaB64(r[0]), k: bytesParaB64(r[1]) };
    });
  }

  function soComputador() { return Promise.reject(new Error("isso só funciona no computador do escritório (onde ficam os certificados)")); }
  function pedir(tipo, dados) { return rest("POST", "robo_pedidos", { tipo: tipo, dados: dados || {} }, "return=minimal"); }

  // ------------------------------------------------------------ /api/... → banco
  function geral() {
    return rest("GET", "robo_geral?id=eq.1&select=dados,atualizado_em").then(function (l) {
      var g = l && l[0];
      return { dados: (g && g.dados) || {}, em: g && g.atualizado_em };
    });
  }

  function dadosRobo() {
    return Promise.all([
      geral(),
      rest("GET", "robo_situacao?select=dados"),
      rest("GET", "robo_pedidos?status=eq.pendente&select=tipo,dados&order=id")
    ]).then(function (r) {
      var g = r[0], obj = {};
      Object.keys(g.dados).forEach(function (k) { if (k !== "clientes") obj[k] = g.dados[k]; });
      obj.empresas = (r[1] || []).map(function (x) { return x.dados; }).filter(function (e) { return e && e.cnpj && e.config; });
      if (!obj.agenda) obj.agenda = {};
      var porCnpj = {};
      obj.empresas.forEach(function (e) { porCnpj[e.cnpj] = e; });
      (r[2] || []).forEach(function (p) {
        var d = p.dados || {};
        if (p.tipo === "salvar" && porCnpj[d.cnpj]) {
          var e = porCnpj[d.cnpj];
          e.config = Object.assign({}, e.config, { ativo: !!d.ativo, codigo: d.codigo || "", cliente: d.cliente || e.config.cliente, nfse_acesso: d.nfse_acesso || e.config.nfse_acesso });
          e.pendente = true;
        } else if (p.tipo === "ligar_todas") {
          obj.empresas.forEach(function (e) {
            if (!e.sem_certificado && e.vence_em && e.vence_em >= hoje() && !e.config.ativo) { e.config = Object.assign({}, e.config, { ativo: true }); e.pendente = true; }
          });
        } else if (p.tipo === "escritorio") obj.cnpj_escritorio = d.cnpj || "";
        else if (p.tipo === "agenda") obj.agenda = { ligada: !!d.ligar, proxima: "", pendente: true };
        else if (p.tipo === "rodar") obj.pedido_rodar = true;
        else if (p.tipo === "competencia") obj.pedido_competencia = true;
      });
      // conexão do computador do escritório
      var avisos = [];
      if (!g.em) avisos.push("O computador do escritório ainda não se conectou. Os dados do robô aparecem depois da primeira sincronização.");
      else {
        var min = (Date.now() - Date.parse(g.em)) / 60000;
        if (min > 30) avisos.push("O computador do escritório não se conecta desde " + dataHora(g.em) + ". Confira se ele está ligado e com internet: enquanto isso, os pedidos feitos aqui ficam na fila.");
      }
      if (obj.pedido_rodar) avisos.push("Captura pedida: o computador do escritório começa em alguns minutos.");
      if (obj.agenda.pendente) avisos.push("Mudança na captura semanal enviada: o computador aplica em alguns minutos.");
      obj.avisos_online = avisos;
      obj.sincronizado_em = g.em || "";
      ULTIMO_ROBO = obj;
      return obj;
    });
  }

  var ROTAS = {
    "/api/dados": function () {
      return Promise.all([
        rest("GET", "certificados?excluido=eq.false&select=*&order=cliente"),
        geral(),
        rest("GET", "certificados_envio?select=rotulo,status,resposta,enviado_em,enviado_por&order=id.desc&limit=20").catch(function () { return []; }),
        rest("GET", "empresas?select=codigo,cnpj,nome,fiscal,contabil,pessoal,legal,ativo,situacao,situacao_rf,situacao_rf_data&order=codigo")
          .catch(function () {   // antes do SQL 10 não existem as colunas de situação
            return rest("GET", "empresas?select=codigo,cnpj,nome,fiscal,contabil,pessoal,legal,ativo&order=codigo");
          }).catch(function () { return []; })
      ]).then(function (r) {
        return { certificados: (r[0] || []).map(paraPainel), clientes: r[1].dados.clientes || [], hoje: hoje(), envios: r[2] || [],
          empresas: r[3] || [] };
      });
    },
    "/api/salvar": function (b) {
      var item;
      try { item = sanear(b && b.item); } catch (e) { return Promise.reject(e); }
      return rest("POST", "certificados?on_conflict=id", item, "resolution=merge-duplicates,return=representation")
        .then(function (l) { return { ok: true, item: paraPainel((l && l[0]) || item) }; });
    },
    "/api/excluir": function (b) {
      var id = String((b && b.id) || "");
      if (!/^[a-f0-9]{16}$/.test(id)) return Promise.reject(new Error("certificado não encontrado"));
      return rest("PATCH", "certificados?id=eq." + id, { excluido: true }, "return=representation").then(function (l) {
        if (!l || !l.length) throw new Error("certificado não encontrado");
        return { ok: true };
      });
    },
    "/api/enviar-pfx": function (b) {
      b = b || {};
      var item = {};
      ["id", "cliente", "codigo", "responsavel", "whatsapp", "email", "acompanhamento", "avisado_em", "obs"].forEach(function (k) {
        if (b.item && b.item[k]) item[k] = texto(b.item[k], 400);
      });
      if (!b.arquivo || !b.senha) return Promise.reject(new Error("escolha o arquivo e digite a senha"));
      if (!window.crypto || !crypto.subtle) return Promise.reject(new Error("este navegador não consegue cifrar o envio; use o Chrome ou o Edge atualizados"));
      return geral().then(function (g) {
        if (!g.dados.chave_envio) throw new Error("o computador do escritório ainda não preparou o envio seguro; tente de novo em 5 minutos");
        return cifrarParaComputador(g.dados.chave_envio, { pfx: b.arquivo, senha: b.senha, item: item });
      }).then(function (env) {
        return rest("POST", "certificados_envio", { rotulo: texto(item.cliente || "certificado sem nome", 150), dados: env }, "return=minimal");
      }).then(function () { return { ok: true, instalado: false }; });
    },
    "/api/empresa/salvar": function (b) {
      var e = (b && b.empresa) || {};
      var item = {
        codigo: digitos(e.codigo).slice(0, 10), cnpj: digitos(e.cnpj).slice(0, 14), nome: texto(e.nome, 150),
        fiscal: texto(e.fiscal, 60), contabil: texto(e.contabil, 60), pessoal: texto(e.pessoal, 60), legal: texto(e.legal, 60)
      };
      if (!item.codigo || !item.nome) return Promise.reject(new Error("informe o código e o nome"));
      if (item.cnpj && item.cnpj.length !== 11 && item.cnpj.length !== 14) return Promise.reject(new Error("CNPJ deve ter 14 números (ou CPF, 11)"));
      var sit = ["ativa", "suspensa", "saiu"].indexOf(e.situacao) >= 0 ? e.situacao : "";
      var gravar = function (x) { return rest("POST", "empresas?on_conflict=codigo", x, "resolution=merge-duplicates,return=minimal"); };
      var comSit = sit ? Object.assign({ situacao: sit }, item) : item;
      return gravar(comSit).catch(function (err) {   // antes do SQL 10 não existe a coluna "situacao"
        if (sit && /situacao/.test(String(err && err.message))) return gravar(item);
        throw err;
      }).then(function () { return { ok: true }; });
    },
    "/api/ler-pfx": soComputador,
    "/api/importar-windows": soComputador,
    "/api/robo": dadosRobo,
    "/api/robo/salvar": function (b) {
      var cnpj = digitos(b && b.cnpj);
      if (cnpj.length !== 14) return Promise.reject(new Error("CNPJ inválido"));
      return pedir("salvar", { cnpj: cnpj, ativo: !!b.ativo, codigo: digitos(b.codigo).slice(0, 10), cliente: texto(b.cliente, 150),
        nfse_acesso: b.nfse_acesso === "certificado" ? "certificado" : "procuracao" })
        .then(function () { return { ok: true }; });
    },
    "/api/robo/ligar-todas": function (b) {
      var n = ((ULTIMO_ROBO && ULTIMO_ROBO.empresas) || []).filter(function (e) {
        return !e.config.ativo && !e.sem_certificado && e.vence_em && e.vence_em >= hoje();
      }).length;
      return pedir("ligar_todas", { ligar: !!(b && b.ligar) }).then(function () { return { ok: true, mudadas: n }; });
    },
    "/api/robo/escritorio": function (b) {
      var cnpj = digitos(b && b.cnpj);
      if (cnpj && cnpj.length !== 14) return Promise.reject(new Error("CNPJ do escritório inválido"));
      return pedir("escritorio", { cnpj: cnpj }).then(function () { return { ok: true }; });
    },
    "/api/robo/agenda": function (b) {
      var ligar = !!(b && b.ligar);
      return pedir("agenda", { ligar: ligar }).then(function () { return { ok: true, agenda: { ligada: ligar, proxima: "", pendente: true } }; });
    },
    "/api/robo/competencia": function (b) {
      var m = String((b && b.competencia) || "");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return Promise.reject(new Error("competência inválida"));
      return pedir("competencia", { competencia: m }).then(function () { return { ok: true }; });
    },
    "/api/robo/rodar": function () {
      return pedir("rodar", {}).then(function () { return { ok: true }; });
    },
    "/api/robos": function () {
      return geral().then(function (g) { return { robos: g.dados.robos || {}, atualizado_em: g.em, admin: PAPEL === "admin" }; });
    },
    "/api/sped": function () {
      return Promise.all([
        rest("GET", "sped_arquivos?select=*&order=recebido_em.desc&limit=1000"),
        rest("GET", "robo_pedidos?select=tipo,status,resposta,pedido_em&tipo=in.(sped_transmitir,sped_processar)&order=id.desc&limit=5")
      ]).then(function (r) {
        return { itens: r[0] || [], pedidos: r[1] || [], admin: PAPEL === "admin" };
      });
    },
    "/api/sped/autorizar": function (b) {
      if (PAPEL !== "admin") return Promise.reject(new Error("só o administrador autoriza a transmissão"));
      var ids = ((b && b.ids) || []).map(String).filter(function (x) { return /^[0-9a-f]{20}$/.test(x); }).slice(0, 200);
      if (!ids.length) return Promise.reject(new Error("nenhum arquivo escolhido"));
      var lotes = [];   // o banco aceita pedidos de até 2000 bytes: 60 arquivos por pedido
      for (var i = 0; i < ids.length; i += 60) lotes.push(pedir("sped_transmitir", { ids: ids.slice(i, i + 60) }));
      return Promise.all(lotes).then(function () { return { ok: true, pendente: true }; });
    },
    "/api/sped/processar": function () {
      return pedir("sped_processar", {}).then(function () { return { ok: true, pendente: true }; });
    },
    "/api/nfa": function () {
      var campos = "id,codigo,empresa,resumo,total,situacao,motivo,conferencia,conf_hash,numero,chave,arquivo,pedido_por,autorizado_por,pedido_em,atualizado_em";
      return Promise.all([
        rest("GET", "notas_avulsas?select=" + campos + "&order=pedido_em.desc&limit=300"),
        rest("GET", "robo_pedidos?status=eq.pendente&tipo=in.(nfa_emitir,nfa_descartar,nfa_refazer)&select=tipo,dados&order=id").catch(function () { return []; })
      ]).then(function (r) {
        var pend = {}, txt = { nfa_emitir: "Ok de emissão enviado: o computador do escritório emite em até 5 minutos.",
          nfa_descartar: "Descarte pedido: o computador aplica em até 5 minutos.", nfa_refazer: "Nova tentativa pedida: em até 5 minutos." };
        (r[1] || []).forEach(function (p) { if (p.dados && p.dados.id) pend[p.dados.id] = txt[p.tipo] || ""; });
        return { itens: r[0] || [], admin: PAPEL === "admin", pend: pend };
      }, function () {
        return { itens: [], admin: PAPEL === "admin", erro: "A aba ainda não está ligada ao banco: falta rodar o SQL 12 (notas avulsas) no Supabase." };
      });
    },
    "/api/nfa/novo": function (b) {
      if (PAPEL !== "admin" && PAPEL !== "editor") return Promise.reject(new Error("seu acesso é só para ver"));
      if (!window.crypto || !crypto.subtle) return Promise.reject(new Error("este navegador não consegue cifrar o pedido; use o Chrome ou o Edge atualizados"));
      return geral().then(function (g) {
        if (!g.dados.chave_envio) throw new Error("o computador do escritório ainda não preparou o envio seguro; tente de novo em 5 minutos");
        return cifrarParaComputador(g.dados.chave_envio, b.nota);
      }).then(function (env) {
        return rest("POST", "notas_avulsas", {
          codigo: texto(b.codigo, 10), empresa: texto(b.empresa, 150), resumo: texto(b.resumo, 300), total: texto(b.total, 30), dados: env
        }, "return=minimal");
      }).then(function () { return { ok: true, pendente: true }; });
    },
    "/api/nfa/emitir": function (b) {
      if (PAPEL !== "admin") return Promise.reject(new Error("só o administrador (Hugo) autoriza a emissão"));
      var id = String((b && b.id) || ""), h = String((b && b.hash) || "");
      if (!/^[A-Za-z0-9-]{1,40}$/.test(id) || !/^[0-9a-f]{64}$/.test(h)) return Promise.reject(new Error("pedido de nota inválido"));
      return pedir("nfa_emitir", { id: id, hash: h }).then(function () { return { ok: true, pendente: true }; });
    },
    "/api/nfa/descartar": function (b) {
      var id = String((b && b.id) || "");
      if (!/^[A-Za-z0-9-]{1,40}$/.test(id)) return Promise.reject(new Error("pedido de nota inválido"));
      return pedir("nfa_descartar", { id: id }).then(function () { return { ok: true, pendente: true }; });
    },
    "/api/nfa/refazer": function (b) {
      var id = String((b && b.id) || "");
      if (!/^[A-Za-z0-9-]{1,40}$/.test(id)) return Promise.reject(new Error("pedido de nota inválido"));
      return pedir("nfa_refazer", { id: id }).then(function () { return { ok: true, pendente: true }; });
    },
    "/api/nfse": function () {
      return Promise.all([
        geral(),
        rest("GET", "robo_pedidos?status=eq.pendente&tipo=eq.competencia&select=dados,pedido_em&order=id").catch(function () { return []; })
      ]).then(function (r) {
        var n = Object.assign({}, r[0].dados.nfse || {});
        n.sincronizado_em = r[0].em || "";
        n.pedidos = (r[1] || []).map(function (p) { return (p.dados && p.dados.competencia) || ""; });
        return n;
      });
    },
    // ---- Robô contábil (SQL 14): regras, contas de banco e plano de contas por empresa
    "/api/contabil": function (_b, q) {
      var cod = String(q.get("codigo") || "").replace(/[^0-9A-Za-z]/g, "").slice(0, 10);
      if (!cod) return Promise.reject(new Error("escolha a empresa"));
      var semTabela = function (e) {
        if (/contabil_|PGRST205|42P01|does not exist|404/i.test(e.message || "")) throw new Error("falta rodar o SQL 14 (robô contábil) no Supabase");
        throw e;
      };
      return Promise.all([
        rest("GET", "contabil_regras?codigo=eq." + cod + "&select=id,codigo,texto,tipo,conta,conta_id,historico,complemento,criado_por,atualizado_em&order=texto"),
        rest("GET", "contabil_contas?codigo=eq." + cod + "&select=*&order=apelido"),
        rest("GET", "contabil_planos?codigo=in.(" + cod + ",PADRAO)&select=codigo,contas,atualizado_em"),
        // SQL 15 (histórico de arquivos): se ainda não rodou, a tela funciona sem a visão por mês
        rest("GET", "contabil_exportacoes?codigo=eq." + cod + "&select=*&order=atualizado_em.desc&limit=200").catch(function () { return []; })
      ]).then(function (r) {
        var p = (r[2] || []).filter(function (x) { return x.codigo === cod; })[0], pp = (r[2] || []).filter(function (x) { return x.codigo === "PADRAO"; })[0];
        return { regras: r[0] || [], contas: r[1] || [], plano: p ? p.contas : null, plano_em: p ? p.atualizado_em : "",
                 plano_padrao: pp ? pp.contas : null, plano_padrao_em: pp ? pp.atualizado_em : "", exportacoes: r[3] || [] };
      }, semTabela);
    },
    "/api/contabil/regra": function (b) {
      var x = b && b.regra || {}, linha = { codigo: x.codigo, texto: x.texto, tipo: x.tipo, conta: x.conta, historico: x.historico || 0, complemento: x.complemento || "" };
      if (x.conta_id) linha.conta_id = x.conta_id;
      else if (x.id) linha.conta_id = "";
      if (x.id) return rest("PATCH", "contabil_regras?id=eq." + encodeURIComponent(x.id), linha, "return=representation").then(function (l) { return { ok: true, regra: l && l[0] }; });
      return rest("POST", "contabil_regras", linha, "return=representation").then(function (l) { return { ok: true, regra: l && l[0] }; });
    },
    "/api/contabil/regra/excluir": function (b) {
      return rest("DELETE", "contabil_regras?id=eq." + encodeURIComponent(String(b && b.id || "")), null, "return=minimal").then(function () { return { ok: true }; });
    },
    "/api/contabil/conta": function (b) {
      var x = b && b.conta || {}, linha = { codigo: x.codigo, apelido: x.apelido, conta: x.conta, ident: x.ident || "" };
      if (x.tipo) { linha.tipo = x.tipo; linha.banco = x.banco || ""; linha.final = x.final || ""; }
      if (x.agencia || x.numero) { linha.agencia = x.agencia || ""; linha.numero = x.numero || ""; }
      else if (x.id && x.tipo) { linha.agencia = ""; linha.numero = ""; }
      if (x.id) return rest("PATCH", "contabil_contas?id=eq." + encodeURIComponent(x.id), linha, "return=representation").then(function (l) { return { ok: true, conta: l && l[0] }; });
      return rest("POST", "contabil_contas", linha, "return=representation").then(function (l) { return { ok: true, conta: l && l[0] }; });
    },
    "/api/contabil/conta/excluir": function (b) {
      return rest("DELETE", "contabil_contas?id=eq." + encodeURIComponent(String(b && b.id || "")), null, "return=minimal").then(function () { return { ok: true }; });
    },
    // SQL 16: lançamentos salvos por mês, resumo de todas as empresas e notas das pastas do Drive
    "/api/contabil/resumo": function () {
      var sem16 = function (e) { if (/contabil_extratos|contabil_notas|PGRST205|42P01|404/i.test(e.message || "")) throw new Error("falta rodar o SQL 16 (robô contábil v3) no Supabase"); throw e; };
      return Promise.all([
        rest("GET", "contabil_extratos?select=codigo,conta_id,mes,total,regra,falta&limit=20000"),
        rest("GET", "contabil_notas?select=codigo,mes,qtd&limit=20000")
      ]).then(function (r) { return { extratos: r[0] || [], notas: r[1] || [] }; }, sem16);
    },
    "/api/contabil/extrato": function (b, q) {
      if (b && b.extrato) {
        var x = b.extrato, id = x.codigo + "|" + x.conta_id + "|" + x.mes;
        if (!(x.linhas || []).length) return rest("DELETE", "contabil_extratos?id=eq." + encodeURIComponent(id), null, "return=minimal").then(function () { return { ok: true }; });
        return rest("POST", "contabil_extratos?on_conflict=id", { id: id, codigo: x.codigo, conta_id: x.conta_id, mes: x.mes, linhas: x.linhas,
          total: x.total || 0, regra: x.regra || 0, falta: x.falta || 0 }, "resolution=merge-duplicates,return=minimal").then(function () { return { ok: true }; });
      }
      var cod = String(q.get("codigo") || ""), conta = String(q.get("conta") || ""), mes = String(q.get("mes") || "");
      if (!/^\d{4}-\d{2}$/.test(mes)) return Promise.reject(new Error("mês inválido"));
      return rest("GET", "contabil_extratos?id=eq." + encodeURIComponent(cod + "|" + conta + "|" + mes) + "&select=linhas,atualizado_em")
        .then(function (l) { return { linhas: l && l[0] ? l[0].linhas : [], atualizado_em: l && l[0] ? l[0].atualizado_em : "" }; });
    },
    "/api/contabil/notas": function (_b, q) {
      var cod = String(q.get("codigo") || "").replace(/[^0-9A-Za-z]/g, ""), de = String(q.get("de") || ""), ate = String(q.get("ate") || "");
      if (!cod || !/^\d{4}-\d{2}$/.test(de) || !/^\d{4}-\d{2}$/.test(ate)) return Promise.reject(new Error("pedido inválido"));
      return rest("GET", "contabil_notas?codigo=eq." + cod + "&mes=gte." + de + "&mes=lte." + ate + "&select=mes,notas")
        .then(function (l) { var m = {}; (l || []).forEach(function (x) { m[x.mes] = x.notas || []; }); return { meses: m }; });
    },
    "/api/contabil/exportacao": function (b) {
      var x = b && b.exportacao || {};
      return rest("POST", "contabil_exportacoes", { codigo: x.codigo, conta_id: x.conta_id || "", conta_nome: x.conta_nome || "", periodo_ini: x.periodo_ini || null,
        periodo_fim: x.periodo_fim || null, total: x.total || 0, regra: x.regra || 0, meses: x.meses || {} }, "return=representation")
        .then(function (l) { return { ok: true, exportacao: l && l[0] }; });
    },
    "/api/contabil/plano": function (b) {
      return rest("POST", "contabil_planos?on_conflict=codigo", { codigo: b.codigo, contas: b.contas || [] }, "resolution=merge-duplicates,return=minimal")
        .then(function () { return { ok: true }; });
    },
    "/api/nfse/notas": function (_b, q) {
      var comp = String(q.get("comp") || ""), cnpj = String(q.get("cnpj") || "").replace(/\D/g, "");
      if (!/^\d{4}-\d{2}$/.test(comp) || cnpj.length !== 14) return Promise.reject(new Error("empresa ou competência inválida"));
      return rest("GET", "nfse_notas?cnpj=eq." + cnpj + "&competencia=eq." + comp + "&select=notas")
        .then(function (l) { return { comp: comp, cnpj: cnpj, notas: (l && l[0]) ? l[0].notas : null }; },
              function () { return { comp: comp, cnpj: cnpj, notas: null, sem_tabela: true }; });
    }
  };

  window.PAINEL_API = function (caminho, corpo) {
    return PRONTO.then(function () {
      var partes = String(caminho).split("?");
      var f = ROTAS[partes[0]];
      if (!f) throw new Error("função não disponível na versão online");
      return f(corpo, new URLSearchParams(partes[1] || ""));
    });
  };

  // ------------------------------------------------------------ aba Equipe (só admin)
  var PAPEIS = { admin: "Administrador", editor: "Pode editar", leitor: "Só ver", robo: "Computador do escritório" };
  function el(tag, attrs, filhos) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "texto") e.textContent = attrs[k];
      else if (k === "classe") e.className = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (filhos || []).forEach(function (f) { if (f) e.appendChild(typeof f === "string" ? document.createTextNode(f) : f); });
    return e;
  }
  function erroEquipe(t) { msg("equipe-msg", t); }

  function souAtendimento() { return !!SESSAO && String(SESSAO.email || "").toLowerCase() === ATENDIMENTO; }

  // senha provisória: 12 caracteres sem os que confundem (0/O, 1/l/I)
  function senhaProvisoria() {
    var alf = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", s = "", n = new Uint32Array(12);
    do {
      crypto.getRandomValues(n);
      s = Array.prototype.map.call(n, function (x) { return alf.charAt(x % alf.length); }).join("");
    } while (!/[0-9]/.test(s) || !/[a-z]/.test(s) || !/[A-Z]/.test(s));
    return s;
  }
  function mostrarConvite(email, senha, nova) {
    $("convite-tit").textContent = nova ? "Senha nova pronta" : "Convite pronto";
    $("convite-texto").textContent = (nova ? "Sua senha da área da equipe foi trocada." : "Você foi convidado(a) para a área da equipe da Staff.") +
      "\nEndereço: " + location.origin + location.pathname +
      "\nE-mail: " + email + "\nSenha provisória: " + senha +
      "\nNo primeiro acesso você cria a sua senha.";
    $("convite-ok").hidden = false;
    $("convite-ok").scrollIntoView({ block: "nearest" });
    $("convite-copiar").focus();
  }
  $("convite-copiar").addEventListener("click", function () {
    var t = $("convite-texto").textContent;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () {
      window.PAINEL.toast("Mensagem copiada. Cole no WhatsApp da pessoa.");
    }, function () { window.PAINEL.toast("Não deu para copiar sozinho: selecione o texto e copie."); });
  });
  $("convite-fechar").addEventListener("click", function () { $("convite-texto").textContent = ""; $("convite-ok").hidden = true; });

  function convidar(email, nome, papel, nova) {
    var senha = senhaProvisoria();
    return rest("POST", "rpc/convidar_usuario", { p_email: email, p_nome: nome, p_papel: papel, p_senha: senha }).then(function () {
      mostrarConvite(email, senha, nova);
      carregarEquipe();
    }, function (e) {
      if (/convidar_usuario|PGRST202|function/i.test(e.message)) throw new Error("falta rodar o SQL 13 (convite de usuários) no Supabase");
      throw e;
    });
  }

  function carregarEquipe() {
    if (PAPEL !== "admin") return;
    var pode = souAtendimento();
    $("form-equipe").hidden = !pode;
    $("eq-so-ver").hidden = pode;
    rest("GET", "equipe?select=email,nome,papel,ativo&order=papel,email").then(function (lista) {
      var tb = $("equipe-linhas");
      tb.textContent = "";
      (lista || []).forEach(function (p) {
        var eu = SESSAO && p.email === SESSAO.email, robo = p.papel === "robo";
        var sel = el("select", { "data-email": p.email, "data-campo": "papel", "aria-label": "Permissão de " + p.email });
        ["admin", "editor", "leitor"].forEach(function (k) {
          var o = el("option", { value: k, texto: PAPEIS[k] });
          if (p.papel === k) o.selected = true;
          sel.appendChild(o);
        });
        if (eu || robo || !pode) sel.disabled = true;
        var acoes = [];
        if (pode && !eu && !robo) {
          acoes.push(el("button", { type: "button", classe: "btn btn-acao", "data-email": p.email, "data-nome": p.nome || "", "data-papel": p.papel, "data-acao": "senha", texto: "Gerar nova senha" }));
          acoes.push(el("button", { type: "button", classe: "btn btn-acao", "data-email": p.email, "data-acao": p.ativo ? "inativar" : "reativar", texto: p.ativo ? "Inativar" : "Reativar" }));
          acoes.push(el("button", { type: "button", classe: "btn btn-acao", "data-email": p.email, "data-acao": "excluir", texto: "Remover" }));
        }
        tb.appendChild(el("tr", null, [
          el("td", { "data-rotulo": "Pessoa" }, [el("span", { classe: "cli-nome", texto: p.nome || (robo ? PAPEIS.robo : "—") }), el("span", { classe: "mini", texto: p.email + (eu ? " (você)" : "") })]),
          el("td", { "data-rotulo": "Permissão" }, [robo ? el("span", { classe: "mini", texto: PAPEIS.robo }) : sel]),
          el("td", { "data-rotulo": "Situação" }, [el("span", { classe: "selo " + (p.ativo ? "ok" : "nao_renova"), texto: p.ativo ? "Ativo" : "Inativo" })]),
          el("td", { "data-rotulo": "Ações" }, acoes)
        ]));
      });
      erroEquipe("");
    }).catch(function (e) { erroEquipe("Erro: " + e.message); });
  }

  document.addEventListener("painel:aba", function (ev) { if (ev.detail === "equipe") carregarEquipe(); });

  $("form-equipe").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var f = this, email = $("eq-email").value.trim().toLowerCase();
    var nome = texto($("eq-nome").value, 80), papel = $("eq-papel").value;
    if (!emailOk(email)) { erroEquipe("Use um e-mail @staffassessoria.com."); return; }
    if (email === ATENDIMENTO) { erroEquipe("O atendimento@ já tem acesso."); return; }
    erroEquipe("");
    ocupado(f, true);
    convidar(email, nome, papel, false).then(function () { f.reset(); })
      .catch(function (e) { erroEquipe("Erro: " + e.message + "."); })
      .then(function () { ocupado(f, false); });
  });

  $("equipe-linhas").addEventListener("change", function (ev) {
    var t = ev.target;
    if (t.getAttribute("data-campo") !== "papel") return;
    rest("PATCH", "equipe?email=eq." + encodeURIComponent(t.getAttribute("data-email")), { papel: t.value }, "return=minimal")
      .then(function () { window.PAINEL.toast("Permissão alterada."); })
      .catch(function (e) { erroEquipe("Erro: " + e.message); carregarEquipe(); });
  });

  $("equipe-linhas").addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-acao]");
    if (!b) return;
    var email = b.getAttribute("data-email"), acao = b.getAttribute("data-acao");
    var filtro = "equipe?email=eq." + encodeURIComponent(email), p;
    if (acao === "senha") {
      if (!confirm("Gerar uma senha provisória nova para " + email + "?\n\nA senha antiga deixa de valer na hora.")) return;
      convidar(email, b.getAttribute("data-nome"), b.getAttribute("data-papel"), true).catch(function (e) { erroEquipe("Erro: " + e.message + "."); });
      return;
    }
    if (acao === "excluir") {
      if (!confirm("Remover " + email + " da lista? A pessoa perde o acesso na hora.")) return;
      p = rest("DELETE", filtro, undefined, "return=minimal");
    } else {
      p = rest("PATCH", filtro, { ativo: acao === "reativar" }, "return=minimal");
    }
    p.then(function () {
      window.PAINEL.toast(acao === "excluir" ? "Removido." : acao === "inativar" ? "Acesso inativado." : "Acesso reativado.");
      carregarEquipe();
    }).catch(function (e) { erroEquipe("Erro: " + e.message); });
  });

  // ------------------------------------------------------------ início
  function iniciar() {
    if (!URL_BASE || !CHAVE || URL_BASE.indexOf("__") >= 0) {
      mostrarTela("login");
      erroLogin("A área da equipe ainda não foi configurada (falta o endereço do banco).");
      return;
    }
    // volta do Google (o Supabase devolve a sessão ou o erro no endereço)
    var h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
    var erroVolta = h.get("error_description") || q.get("error_description");
    if (erroVolta) {
      history.replaceState(null, "", enderecoVolta());
      mostrarTela("login");
      erroVolta = erroVolta.replace(/\+/g, " ");
      erroLogin(/database error|não autorizado|nao autorizado|saving new user/i.test(erroVolta)
        ? "Esta conta Google não tem acesso. Entre com atendimento@, fiscal@, contabil@ ou pessoal@staffassessoria.com."
        : erroTraduzido(erroVolta));
      return;
    }
    if (h.get("access_token")) {
      guardarSessao(sessaoDe({ access_token: h.get("access_token"), refresh_token: h.get("refresh_token"), expires_at: Number(h.get("expires_at")) || 0, expires_in: h.get("expires_in") }));
      history.replaceState(null, "", enderecoVolta());
      chamar("/auth/v1/user", { token: SESSAO.access_token }).then(function (u) {
        SESSAO.email = (u && u.email) || "";
        guardarSessao(SESSAO);
        entrarNoPainel();
      }).catch(function () { guardarSessao(null); mostrarTela("login"); erroLogin("Não foi possível concluir a entrada. Clique em Entrar com o Google de novo."); });
      return;
    }
    try { SESSAO = JSON.parse(localStorage.getItem(CHAVE_SESSAO) || "null"); } catch (e) { SESSAO = null; }
    if (SESSAO && SESSAO.access_token) entrarNoPainel();
    else mostrarTela("login");
  }
  iniciar();
})();
