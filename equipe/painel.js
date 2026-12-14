(function () {
  "use strict";

  // Na versão online (site/equipe) o online.js define window.PAINEL_API (Supabase);
  // aqui no computador o painel fala com o servidor.py pelo token.
  var META_TOKEN = document.querySelector('meta[name="painel-token"]');
  var TOKEN = META_TOKEN ? META_TOKEN.content : "";
  var DADOS = { certificados: [], clientes: [], hoje: "" };
  var EDITANDO = null;      // certificado em edição (ou null = novo)
  var AVISANDO = null;      // certificado do diálogo de aviso
  var $ = function (id) { return document.getElementById(id); };

  // ------------------------------------------------------------ utilidades
  function api(caminho, corpo) {
    if (window.PAINEL_API) return window.PAINEL_API(caminho, corpo);
    var op ={ headers: { "X-Painel-Token": TOKEN } };
    if (corpo) {
      op.method = "POST";
      op.headers["Content-Type"] = "application/json";
      op.body = JSON.stringify(corpo);
    }
    return fetch(caminho, op).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.erro || "não foi possível falar com o painel");
        return j;
      });
    }, function () {
      throw new Error("o painel foi fechado. Abra de novo pelo atalho ABRIR-PAINEL-CERTIFICADOS");
    });
  }

  function el(tag, attrs, filhos) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "texto") e.textContent = attrs[k];
      else if (k === "classe") e.className = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (filhos || []).forEach(function (f) { if (f) e.appendChild(typeof f === "string" ? document.createTextNode(f) : f); });
    return e;
  }

  function semAcento(s) {
    return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  }

  function dataBr(iso) {
    if (!iso) return "";
    var p = iso.split("-");
    return p[2] + "/" + p[1] + "/" + p[0];
  }

  function diasAte(iso) {
    var a = Date.parse(DADOS.hoje + "T00:00:00Z");
    var b = Date.parse(iso + "T00:00:00Z");
    return Math.round((b - a) / 86400000);
  }

  function situacao(c) {
    if (c.nao_cad) return "nao_cad";
    if (c.acompanhamento === "nao_renova") return "nao_renova";
    if (c.acompanhamento === "sem_certificado") return "sem_cert";
    var d = diasAte(c.vence_em);
    if (d < 0) return "vencido";
    if (d <= 7) return "urgente";
    if (d <= 30) return "atencao";
    return "ok";
  }

  function textoSituacao(c) {
    var d = diasAte(c.vence_em);
    if (c.nao_cad) return "Não cadastrado";
    if (c.acompanhamento === "nao_renova") return "Não vai renovar";
    if (c.acompanhamento === "sem_certificado") return "Sem certificado · emitir";
    if (d < 0) return d === -1 ? "Venceu ontem" : "Venceu há " + (-d) + " dias";
    if (d === 0) return "Vence hoje";
    if (d === 1) return "Vence amanhã";
    return "Faltam " + d + " dias";
  }

  var toastTimer;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3500);
  }

  function erroGeral(msg) {
    var e = $("erro-geral");
    e.textContent = msg || "";
    e.hidden = !msg;
  }

  // ------------------------------------------------------------ carregar
  function carregar() {
    return api("/api/dados").then(function (j) {
      DADOS = j;
      erroGeral("");
      preencherListas();
      render();
      renderCarteiraTudo();
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); });
  }

  function preencherListas() {
    var dl = $("lista-clientes");
    dl.textContent = "";
    DADOS.clientes.forEach(function (c) {
      dl.appendChild(el("option", { value: c.nome, label: c.codigo ? "código " + c.codigo : "sem código" }));
    });
    var resp = {};
    ["Arquimedes", "Bárbara", "Carol", "Cris", "Hugo", "Ítalo", "Yuana"].forEach(function (n) { resp[n] = 1; });
    DADOS.certificados.forEach(function (c) { if (c.responsavel) resp[c.responsavel] = 1; });
    var dr = $("lista-resp");
    dr.textContent = "";
    Object.keys(resp).sort().forEach(function (n) { dr.appendChild(el("option", { value: n })); });
  }

  // ------------------------------------------------------------ lista
  // Empresas do escritório (lista do Drive 1CLIENTES) que ainda não têm certificado na lista
  function naoCadastrados() {
    var codigos = {}, nomes = {};
    DADOS.certificados.forEach(function (c) {
      if (c.codigo) codigos[c.codigo] = 1;
      nomes[semAcento(c.cliente).trim()] = 1;
      if (c.titular) nomes[semAcento(c.titular).trim()] = 1;
    });
    var vistos = {};
    return (DADOS.clientes || []).filter(function (e) {
      var n = semAcento(e.nome).trim();
      if (!n || vistos[n] || (e.codigo && codigos[e.codigo]) || nomes[n]) return false;
      vistos[n] = 1;
      return true;
    }).map(function (e) {
      return { id: "", nao_cad: true, cliente: e.nome, codigo: e.codigo || "", tipo: "", vence_em: "", avisado_em: "", acompanhamento: "" };
    });
  }
  function todas() { return DADOS.certificados.concat(naoCadastrados()); }

  function filtrados() {
    var busca = semAcento($("busca").value).trim();
    var buscaDig = busca.replace(/\D/g, "");
    var sit = $("f-sit").value, tipo = $("f-tipo").value, aviso = $("f-aviso").value;
    return todas().filter(function (c) {
      if (sit && situacao(c) !== sit) return false;
      if (tipo && c.tipo !== tipo) return false;
      if (aviso === "sim" && !c.avisado_em) return false;
      if (aviso === "nao" && c.avisado_em) return false;
      if (busca) {
        var alvo = semAcento([c.cliente, c.titular, c.codigo, c.ac, c.responsavel].join(" "));
        var ok = alvo.indexOf(busca) >= 0;
        if (!ok && buscaDig.length >= 3) ok = (c.documento || "").replace(/\D/g, "").indexOf(buscaDig) >= 0 || c.codigo === buscaDig;
        if (!ok) return false;
      }
      return true;
    }).sort(function (a, b) {
      var ordem = { vencido: 0, urgente: 1, sem_cert: 2, atencao: 3, ok: 4, nao_renova: 5, nao_cad: 6 };
      var oa = ordem[situacao(a)], ob = ordem[situacao(b)];
      if (oa !== ob) return oa - ob;
      if (oa === 6) return a.cliente.localeCompare(b.cliente, "pt-BR");
      return a.vence_em < b.vence_em ? -1 : a.vence_em > b.vence_em ? 1 : a.cliente.localeCompare(b.cliente, "pt-BR");
    });
  }

  var enviosTimer = null;
  function renderEnvios() {
    var av = $("avisos-venc"), pendente = false;
    av.textContent = "";
    (DADOS.envios || []).forEach(function (e) {
      var dias = (Date.now() - Date.parse(e.enviado_em)) / 86400000;
      if (e.status === "pendente") {
        pendente = true;
        av.appendChild(el("p", { classe: "aviso-amarelo", texto: "Certificado de " + e.rotulo + " enviado: o computador do escritório instala em alguns minutos." }));
      } else if (e.status === "erro" && dias < 7) {
        av.appendChild(el("p", { classe: "aviso-erro", texto: "Não deu para instalar o certificado de " + e.rotulo + ": " + e.resposta + ". Confira o arquivo e a senha e envie de novo." }));
      }
    });
    clearTimeout(enviosTimer);
    if (pendente) enviosTimer = setTimeout(carregar, 60000);
  }

  function render() {
    renderEnvios();
    var cont = { vencido: 0, urgente: 0, atencao: 0, ok: 0, sem_cert: 0, nao_cad: 0 };
    var tudo = todas();
    tudo.forEach(function (c) { var s = situacao(c); if (s in cont) cont[s]++; });
    Object.keys(cont).forEach(function (k) { $("n-" + k).textContent = cont[k]; });

    var sit = $("f-sit").value;
    document.querySelectorAll("[data-filtro-sit]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-filtro-sit") === sit ? "true" : "false");
    });
    var temFiltro = !!($("busca").value || sit || $("f-tipo").value || $("f-aviso").value);
    $("limpar").hidden = !temFiltro;

    var lista = filtrados();
    var tb = $("linhas");
    tb.textContent = "";
    lista.forEach(function (c) { tb.appendChild(linha(c)); });

    var total = tudo.length;
    $("tabela").hidden = lista.length === 0;
    $("vazio").hidden = lista.length !== 0;
    $("vazio-txt").textContent = total ? "Nenhuma empresa com esses filtros." : "Nenhum certificado cadastrado ainda.";
    $("btn-novo-2").hidden = total > 0;
    $("contagem").textContent = total
      ? (temFiltro ? "Mostrando " + lista.length + " de " + total + " empresas" : total + " empresas · " + DADOS.certificados.length + " com certificado") + " · ordenadas pelo vencimento"
      : "";
  }

  function linha(c) {
    var s = situacao(c);
    if (s === "nao_cad") {
      var bCad = el("button", { type: "button", classe: "btn btn-acao principal", "data-acao": "cadastrar", "data-nome": c.cliente, "data-codigo": c.codigo, texto: "Cadastrar" });
      bCad.setAttribute("aria-label", "Cadastrar o certificado de " + c.cliente);
      return el("tr", null, [
        el("td", { "data-rotulo": "Situação" }, [el("span", { classe: "selo nao_cad", texto: "Não cadastrado" })]),
        el("td", { "data-rotulo": "Cliente" }, [
          el("span", { classe: "cli-nome", texto: c.cliente }),
          el("span", { classe: "mini", texto: c.codigo ? "Código " + c.codigo : "Sem código" })
        ]),
        el("td", { "data-rotulo": "Certificado" }, [el("span", { classe: "mini", texto: "—" })]),
        el("td", { "data-rotulo": "Vence em", classe: "data", texto: "" }),
        el("td", { "data-rotulo": "Aviso ao cliente" }, [el("span", { classe: "aviso-status mini", texto: "—" })]),
        el("td", null, [el("div", { classe: "acoes" }, [bCad])])
      ]);
    }
    var precisaAviso = (s === "vencido" || s === "urgente" || s === "atencao" || s === "sem_cert") && !c.avisado_em;

    var avisoTxt;
    if (c.avisado_em) {
      avisoTxt = el("span", { classe: "aviso-status" }, [
        "Avisado em " + dataBr(c.avisado_em),
        c.acompanhamento === "renovando" ? el("span", { classe: "mini", texto: "Renovação em andamento" }) : null
      ]);
    } else if (c.acompanhamento === "renovando") {
      avisoTxt = el("span", { classe: "aviso-status", texto: "Renovação em andamento" });
    } else if (precisaAviso) {
      avisoTxt = el("span", { classe: "aviso-status pendente", texto: "Falta avisar" });
    } else {
      avisoTxt = el("span", { classe: "aviso-status mini", texto: "—" });
    }

    var cert = [c.tipo];
    var det = [c.titular, c.documento].filter(Boolean).join(" · ");

    var bAvisar = el("button", { type: "button", classe: "btn btn-acao" + (precisaAviso ? " principal" : ""), "data-acao": "avisar", "data-id": c.id, texto: "Avisar" });
    var bEditar = el("button", { type: "button", classe: "btn btn-acao", "data-acao": "editar", "data-id": c.id, texto: "Editar" });
    var bExcluir = el("button", { type: "button", classe: "btn btn-acao", "data-acao": "excluir", "data-id": c.id, texto: "Excluir" });
    bAvisar.setAttribute("aria-label", "Avisar " + c.cliente);
    bEditar.setAttribute("aria-label", "Editar " + c.cliente);
    bExcluir.setAttribute("aria-label", "Excluir " + c.cliente);

    return el("tr", null, [
      el("td", { "data-rotulo": "Situação" }, [el("span", { classe: "selo " + s, texto: textoSituacao(c) })]),
      el("td", { "data-rotulo": "Cliente" }, [
        el("span", { classe: "cli-nome", texto: c.cliente }),
        el("span", { classe: "mini", texto: (c.codigo ? "Código " + c.codigo : "Sem código") + (c.responsavel ? " · " + c.responsavel : "") })
      ]),
      el("td", { "data-rotulo": "Certificado" }, [
        cert.join(""),
        det ? el("span", { classe: "mini", texto: det }) : null,
        c.ac ? el("span", { classe: "mini", texto: c.ac }) : null
      ]),
      el("td", { "data-rotulo": "Vence em", classe: "data", texto: dataBr(c.vence_em) }),
      el("td", { "data-rotulo": "Aviso ao cliente" }, [avisoTxt]),
      el("td", null, [el("div", { classe: "acoes" }, [bAvisar, bEditar, bExcluir])])
    ]);
  }

  // ------------------------------------------------------------ cadastro
  var CAMPOS = {
    cliente: "c-cliente", codigo: "c-codigo", tipo: "c-tipo", titular: "c-titular",
    documento: "c-documento", ac: "c-ac", emitido_em: "c-emitido", vence_em: "c-vence",
    responsavel: "c-resp", whatsapp: "c-whats", email: "c-email",
    acompanhamento: "c-acomp", avisado_em: "c-avisado", obs: "c-obs"
  };

  function abrirCadastro(c) {
    EDITANDO = c && c.id ? c : null;      // sem id = empresa da lista ainda sem certificado (só preenche)
    $("dlg-cert-tit").textContent = EDITANDO ? "Editar certificado" : "Cadastrar certificado";
    $("pfx-instalar").checked = true;
    Object.keys(CAMPOS).forEach(function (k) {
      var v = c ? (c[k] || "") : "";
      if (k === "tipo" && !v) v = "e-CNPJ A1";
      if (k === "whatsapp" && v) v = formatarFone(v);
      $(CAMPOS[k]).value = v;
    });
    $("pfx-arquivo").value = "";
    $("pfx-senha").value = "";
    msgPfx("", "");
    erroForm("");
    $("dlg-cert").showModal();
    $(EDITANDO ? "c-cliente" : "pfx-arquivo").focus();
  }

  function formatarFone(d) {
    d = String(d).replace(/\D/g, "");
    if (d.indexOf("55") === 0 && d.length >= 12) d = d.slice(2);
    if (d.length === 11) return "(" + d.slice(0, 2) + ") " + d.slice(2, 7) + "-" + d.slice(7);
    if (d.length === 10) return "(" + d.slice(0, 2) + ") " + d.slice(2, 6) + "-" + d.slice(6);
    return d;
  }

  function msgPfx(txt, tipo) {
    var m = $("pfx-msg");
    m.textContent = txt;
    m.className = "msg-pfx" + (tipo ? " " + tipo : "");
  }

  function erroForm(txt) {
    $("erro-form").textContent = txt;
    $("erro-form").hidden = !txt;
  }

  // Preenche código e nome quando o cliente vem da lista do Drive
  $("c-cliente").addEventListener("change", function () {
    var v = semAcento(this.value).trim();
    var achou = DADOS.clientes.filter(function (c) { return semAcento(c.nome) === v; })[0];
    if (achou && achou.codigo && !$("c-codigo").value) $("c-codigo").value = achou.codigo;
  });

  function lerArquivo(arq) {
    return new Promise(function (ok, falha) {
      if (arq.size > 100000) { falha(new Error("esse arquivo é grande demais para ser um certificado")); return; }
      var leitor = new FileReader();
      leitor.onload = function () {
        var bytes = new Uint8Array(leitor.result), bin = "";
        for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        ok(btoa(bin));
      };
      leitor.onerror = function () { falha(new Error("não foi possível abrir o arquivo")); };
      leitor.readAsArrayBuffer(arq);
    });
  }

  $("pfx-ler").addEventListener("click", function () {
    var arq = $("pfx-arquivo").files[0];
    var senha = $("pfx-senha").value;
    if (!arq) { msgPfx("Escolha o arquivo .pfx ou .p12.", "erro"); $("pfx-arquivo").focus(); return; }
    var botao = this;
    botao.setAttribute("aria-disabled", "true");
    msgPfx("Lendo o certificado…", "");
    lerArquivo(arq).then(function (b64) {
      return api("/api/ler-pfx", { arquivo: b64, senha: senha }).then(function (r) {
        $("c-titular").value = r.titular || "";
        $("c-documento").value = r.documento || "";
        $("c-ac").value = r.ac || "";
        $("c-emitido").value = r.emitido_em || "";
        $("c-vence").value = r.vence_em || "";
        if (r.tipo && r.tipo !== "Outro") $("c-tipo").value = r.tipo;
        if (!$("c-cliente").value && r.titular) {
          var t = semAcento(r.titular);
          var achou = DADOS.clientes.filter(function (c) { return semAcento(c.nome) === t || t.indexOf(semAcento(c.nome)) === 0; })[0];
          $("c-cliente").value = achou ? achou.nome : r.titular;
          if (achou && achou.codigo) $("c-codigo").value = achou.codigo;
        }
        msgPfx("Pronto: vence em " + dataBr(r.vence_em) + ". Confira os campos e clique em Salvar" +
          ($("pfx-instalar").checked ? " (o certificado será instalado para o robô)." : "."), "ok");
      });
    }).catch(function (e) {
      msgPfx(e.message.charAt(0).toUpperCase() + e.message.slice(1) + ".", "erro");
    }).then(function () { botao.removeAttribute("aria-disabled"); });
  });

  // Salvar com arquivo + senha: o certificado vai para o computador do escritório
  // (instala no Windows e guarda cópia cifrada para o robô), como o cadastro da Domínio.
  function enviarPfx(item) {
    var arq = $("pfx-arquivo").files[0], senha = $("pfx-senha").value;
    if (!senha) { erroForm("Digite a senha do certificado."); $("pfx-senha").focus(); return; }
    $("btn-salvar").setAttribute("aria-disabled", "true");
    lerArquivo(arq).then(function (b64) {
      return api("/api/enviar-pfx", { arquivo: b64, senha: senha, item: item });
    }).then(function (r) {
      $("dlg-cert").close();
      toast(r.instalado
        ? "Certificado instalado para o robô" + (r.item && r.item.vence_em ? ": vence em " + dataBr(r.item.vence_em) : "") + "."
        : "Certificado enviado com segurança. Em até 5 minutos o computador do escritório instala e ele aparece na lista com a validade.");
      return carregar();
    }).catch(function (e) {
      erroForm(e.message.charAt(0).toUpperCase() + e.message.slice(1) + ".");
    }).then(function () { $("btn-salvar").removeAttribute("aria-disabled"); });
  }

  $("form-cert").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var item = {};
    Object.keys(CAMPOS).forEach(function (k) { item[k] = $(CAMPOS[k]).value.trim(); });
    if (EDITANDO) item.id = EDITANDO.id;
    if ($("pfx-arquivo").files[0] && $("pfx-instalar").checked) { enviarPfx(item); return; }
    if (!item.cliente) { erroForm("Informe o cliente."); $("c-cliente").focus(); return; }
    if (!item.vence_em && item.acompanhamento !== "sem_certificado") { erroForm("Informe a data de vencimento (ou leia o arquivo .pfx)."); $("c-vence").focus(); return; }
    var zerou = false;
    if (EDITANDO) {
      item.id = EDITANDO.id;
      // certificado renovado: data nova e longe → começa um novo ciclo de aviso
      if (item.vence_em !== EDITANDO.vence_em && diasAte(item.vence_em) > 30 &&
          item.avisado_em === (EDITANDO.avisado_em || "") && item.acompanhamento === (EDITANDO.acompanhamento || "") &&
          (item.avisado_em || item.acompanhamento)) {
        item.avisado_em = ""; item.acompanhamento = ""; zerou = true;
      }
    }
    if (item.avisado_em && !item.acompanhamento) item.acompanhamento = "avisado";
    // certificado emitido: tinha "sem certificado" e agora tem data → sai da pendência
    if (item.acompanhamento === "sem_certificado" && item.vence_em && diasAte(item.vence_em) >= 0 && EDITANDO && !EDITANDO.vence_em) {
      item.acompanhamento = ""; item.avisado_em = "";
    }
    $("btn-salvar").setAttribute("aria-disabled", "true");
    api("/api/salvar", { item: item }).then(function () {
      $("dlg-cert").close();
      toast(zerou ? "Salvo. Como o certificado foi renovado, o aviso voltou a zero." : "Certificado salvo.");
      return carregar();
    }).catch(function (e) {
      erroForm(e.message.charAt(0).toUpperCase() + e.message.slice(1) + ".");
    }).then(function () { $("btn-salvar").removeAttribute("aria-disabled"); });
  });

  // ------------------------------------------------------------ aviso
  function mensagem(c) {
    if (c.acompanhamento === "sem_certificado") {
      return "Olá! Aqui é da Staff Contabilidade.\n\n" +
        "A " + c.cliente + " ainda não tem certificado digital (e-CNPJ) cadastrado com a gente.\n\n" +
        "Com o certificado, conseguimos baixar automaticamente as notas fiscais de compra e venda da empresa direto da SEFAZ, além de acessar o e-CAC e enviar as obrigações sem depender de procuração.\n\n" +
        "Podemos ajudar com a emissão? É só responder esta mensagem que combinamos os próximos passos.\n\n" +
        "Staff Contabilidade";
    }
    var d = diasAte(c.vence_em);
    var quem = c.cliente;
    var oque = "o certificado digital " + c.tipo.replace(/ A[13]$/, "") + (c.tipo.indexOf("CPF") >= 0 && c.titular ? " de " + c.titular : "");
    var quando;
    if (d < 0) quando = "venceu em " + dataBr(c.vence_em);
    else if (d === 0) quando = "vence hoje (" + dataBr(c.vence_em) + ")";
    else quando = "vence em " + dataBr(c.vence_em) + " (faltam " + d + (d === 1 ? " dia" : " dias") + ")";
    return "Olá! Aqui é da Staff Contabilidade.\n\n" +
      "Passando para avisar que " + oque + " da " + quem + " " + quando + ".\n\n" +
      "Sem o certificado válido ficam parados a emissão de notas fiscais, o acesso ao e-CAC e o envio de obrigações da empresa." +
      (d < 0 ? " É importante renovar o quanto antes." : "") + "\n\n" +
      "Podemos ajudar com a renovação? É só responder esta mensagem que combinamos os próximos passos.\n\n" +
      "Staff Contabilidade";
  }

  function abrirAviso(c) {
    AVISANDO = c;
    $("aviso-quem").textContent = c.cliente + " · " + c.tipo + " · " + textoSituacao(c).toLowerCase() +
      (c.avisado_em ? " · já avisado em " + dataBr(c.avisado_em) : "");
    $("aviso-texto").value = mensagem(c);
    $("aviso-msg").textContent = "";
    atualizarLinksAviso();
    $("dlg-aviso").showModal();
    $("aviso-texto").focus();
  }

  function atualizarLinksAviso() {
    var c = AVISANDO, txt = $("aviso-texto").value;
    var w = $("aviso-whats");
    var numero = String(c.whatsapp || "").replace(/\D/g, "").slice(0, 15);   // só dígitos: nada estranho entra no link
    w.href = "https://wa.me/" + numero + "?text=" + encodeURIComponent(txt);
    w.textContent = numero ? "Abrir no WhatsApp" : "WhatsApp (escolher contato)";
    var m = $("aviso-email");
    if (c.email) {
      m.href = "mailto:" + encodeURIComponent(c.email).replace(/%40/g, "@") +
        "?subject=" + encodeURIComponent("Certificado digital " + (c.acompanhamento === "sem_certificado" ? "para emitir" : diasAte(c.vence_em) < 0 ? "vencido" : "perto do vencimento") + " - " + c.cliente) +
        "&body=" + encodeURIComponent(txt);
      m.removeAttribute("aria-disabled");
      m.textContent = "Abrir e-mail";
    } else {
      m.removeAttribute("href");
      m.setAttribute("aria-disabled", "true");
      m.textContent = "Sem e-mail cadastrado";
    }
  }

  $("aviso-texto").addEventListener("input", atualizarLinksAviso);

  $("aviso-copiar").addEventListener("click", function () {
    var txt = $("aviso-texto").value;
    var fim = function () { $("aviso-msg").textContent = "Texto copiado. Cole no WhatsApp ou no e-mail do cliente."; $("aviso-msg").className = "msg-pfx ok"; };
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(fim, function () { $("aviso-texto").select(); document.execCommand("copy"); fim(); });
    else { $("aviso-texto").select(); document.execCommand("copy"); fim(); }
  });

  $("aviso-marcar").addEventListener("click", function () {
    var c = Object.assign({}, AVISANDO, { avisado_em: DADOS.hoje });
    if (!c.acompanhamento) c.acompanhamento = "avisado";
    api("/api/salvar", { item: c }).then(function () {
      $("dlg-aviso").close();
      toast("Marcado: " + c.cliente + " avisado hoje.");
      return carregar();
    }).catch(function (e) { $("aviso-msg").textContent = "Erro: " + e.message + "."; $("aviso-msg").className = "msg-pfx erro"; });
  });

  // ------------------------------------------------------------ eventos gerais
  function porId(id) { return DADOS.certificados.filter(function (c) { return c.id === id; })[0]; }

  $("linhas").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-acao]");
    if (!b) return;
    if (b.getAttribute("data-acao") === "cadastrar") {
      abrirCadastro({ cliente: b.getAttribute("data-nome"), codigo: b.getAttribute("data-codigo") || "", tipo: "e-CNPJ A1" });
      return;
    }
    var c = porId(b.getAttribute("data-id"));
    if (!c) return;
    var acao = b.getAttribute("data-acao");
    if (acao === "editar") abrirCadastro(c);
    else if (acao === "avisar") abrirAviso(c);
    else if (acao === "excluir") {
      if (!confirm("Excluir o certificado de " + c.cliente + " (" + c.tipo + ", vence " + dataBr(c.vence_em) + ")?\n\nUma cópia da lista anterior fica em dados\\certificados.json.bak.")) return;
      api("/api/excluir", { id: c.id }).then(function () { toast("Certificado excluído."); return carregar(); })
        .catch(function (e) { erroGeral("Erro: " + e.message + "."); });
    }
  });

  document.querySelectorAll("[data-filtro-sit]").forEach(function (b) {
    b.addEventListener("click", function () {
      var v = b.getAttribute("data-filtro-sit");
      $("f-sit").value = $("f-sit").value === v ? "" : v;
      render();
    });
  });
  ["busca", "f-sit", "f-tipo", "f-aviso"].forEach(function (id) {
    $(id).addEventListener(id === "busca" ? "input" : "change", render);
  });
  $("limpar").addEventListener("click", function () {
    $("busca").value = ""; $("f-sit").value = ""; $("f-tipo").value = ""; $("f-aviso").value = "";
    render();
    $("busca").focus();
  });
  $("btn-novo").addEventListener("click", function () { abrirCadastro(null); });
  $("btn-novo-2").addEventListener("click", function () { abrirCadastro(null); });
  document.querySelectorAll("[data-fechar]").forEach(function (b) {
    b.addEventListener("click", function () { b.closest("dialog").close(); });
  });
  // fechar o diálogo de cadastro limpa a senha, por garantia
  $("dlg-cert").addEventListener("close", function () { $("pfx-senha").value = ""; $("pfx-arquivo").value = ""; });

  // ------------------------------------------------------------ abas
  var ABA = "painel";
  function abasVisiveis() {
    return Array.prototype.filter.call(document.querySelectorAll(".abas-in [role=tab]"), function (t) { return !t.hidden; })
      .map(function (t) { return t.id.slice(4); });
  }
  function mostrarAba(qual, foco) {
    ABA = qual;
    Array.prototype.forEach.call(document.querySelectorAll(".abas-in [role=tab]"), function (t) {
      var k = t.id.slice(4), sel = k === qual;
      t.setAttribute("aria-selected", sel ? "true" : "false");
      t.tabIndex = sel ? 0 : -1;
      $("aba-" + k).hidden = !sel;
    });
    if (foco) $("tab-" + qual).focus();
    menuLateral(false);
    window.scrollTo(0, 0);
    if (qual === "robo" || qual === "clientes") carregarRobo();
    document.dispatchEvent(new CustomEvent("painel:aba", { detail: qual }));
  }
  Array.prototype.forEach.call(document.querySelectorAll(".abas-in [role=tab]"), function (t) {
    t.addEventListener("click", function () { mostrarAba(t.id.slice(4)); });
  });
  document.querySelector(".abas-in").addEventListener("keydown", function (ev) {
    var frente = ev.key === "ArrowDown" || ev.key === "ArrowRight", tras = ev.key === "ArrowUp" || ev.key === "ArrowLeft";
    if (!frente && !tras) return;
    ev.preventDefault();
    var abas = abasVisiveis(), i = abas.indexOf(ABA);
    mostrarAba(abas[(i + (frente ? 1 : abas.length - 1)) % abas.length], true);
  });

  // menu lateral no celular (botão ☰ no topo)
  function menuLateral(abrir) {
    var b = $("btn-menu");
    if (!b) return;
    $("lateral").classList.toggle("aberta", !!abrir);
    document.body.classList.toggle("menu-aberto", !!abrir);
    b.setAttribute("aria-expanded", abrir ? "true" : "false");
    if (abrir) { var t = document.querySelector('.lateral [aria-selected="true"]'); if (t) t.focus(); }
  }
  $("btn-menu").addEventListener("click", function () { menuLateral(!$("lateral").classList.contains("aberta")); });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && $("lateral").classList.contains("aberta")) { menuLateral(false); $("btn-menu").focus(); }
  });
  document.addEventListener("click", function (ev) {
    if (document.body.classList.contains("menu-aberto") && !ev.target.closest("#lateral, #btn-menu")) menuLateral(false);
  });

  // aparência: claro, escuro ou automático (igual ao computador/celular). Fica só neste navegador.
  var TEMA_CHAVE = "staff-tema";
  function aplicarTema(t) {
    if (t !== "claro" && t !== "escuro") t = "auto";
    if (t === "auto") document.documentElement.removeAttribute("data-tema");
    else document.documentElement.setAttribute("data-tema", t);
    Array.prototype.forEach.call(document.querySelectorAll(".tema-op"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-tema") === t ? "true" : "false");
    });
    try { localStorage.setItem(TEMA_CHAVE, t); } catch (e) { /* sem armazenamento: vale só agora */ }
  }
  Array.prototype.forEach.call(document.querySelectorAll(".tema-op"), function (b) {
    b.addEventListener("click", function () { aplicarTema(b.getAttribute("data-tema")); });
  });
  (function () { var t = "auto"; try { t = localStorage.getItem(TEMA_CHAVE) || "auto"; } catch (e) { t = "auto"; } aplicarTema(t); })();

  $("btn-importar").addEventListener("click", function () {
    if (!confirm("Trazer para a lista os certificados e-CNPJ instalados neste Windows?\n\nSó entram os que ainda não estão na lista (mesmo CNPJ e mesma data de vencimento). Depois confira o nome e o código de cada um.")) return;
    api("/api/importar-windows", {}).then(function (r) {
      toast(r.novos ? r.novos + " certificado(s) trazido(s) do Windows." : "Nenhum certificado novo: todos já estavam na lista.");
      return carregar();
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); });
  });

  // ------------------------------------------------------------ robô de notas
  var ROBO = { empresas: [] }, roboTimer = null;

  function carregarRobo() {
    return api("/api/robo").then(function (j) {
      ROBO = j;
      erroGeral("");
      renderRobo();
      renderCarteiraTudo();
      clearTimeout(roboTimer);
      if (j.rodando && (ABA === "robo" || ABA === "clientes")) roboTimer = setTimeout(carregarRobo, window.PAINEL_INTERVALO_ROBO || 4000);
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); });
  }

  function dataHoraBr(iso) {
    if (!iso) return "";
    return dataBr(iso.slice(0, 10)) + " " + iso.slice(11, 16);
  }
  function cnpjFmt(d) { return String(d || "").replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5"); }
  function temErro(est) {
    return ["nfe", "cte", "nfse"].some(function (k) { return est[k] && est[k].erro; }) || (est.drive && est.drive.erro);
  }

  function robosFiltrados() {
    var busca = semAcento($("robo-busca").value).trim(), dig = busca.replace(/\D/g, "");
    var f = $("robo-filtro").value;
    return ROBO.empresas.filter(function (e) {
      var cfg = e.config || {}, est = e.estado || {};
      if (f === "ativas" && !cfg.ativo) return false;
      if (f === "inativas" && cfg.ativo) return false;
      if (f === "erro" && !(cfg.ativo && temErro(est))) return false;
      if (f === "vencido" && !(e.sem_certificado || (e.vence_em && diasAte(e.vence_em) < 0))) return false;
      if (busca) {
        var ok = semAcento([cfg.cliente, e.titular, cfg.codigo].join(" ")).indexOf(busca) >= 0;
        if (!ok && dig.length >= 3) ok = e.cnpj.indexOf(dig) >= 0 || cfg.codigo === dig;
        if (!ok) return false;
      }
      return true;
    }).sort(function (a, b) {
      var aa = a.config.ativo ? 0 : 1, bb = b.config.ativo ? 0 : 1;
      if (aa !== bb) return aa - bb;
      return String(a.config.cliente).localeCompare(String(b.config.cliente), "pt-BR");
    });
  }

  function renderRobo() {
    // captura semanal (tarefa do Windows)
    var ag = ROBO.agenda || {};
    var selo = $("agenda-selo");
    selo.textContent = ag.ligada ? "Ligada" : "Desligada";
    selo.className = "selo " + (ag.ligada ? "ok" : "nao_renova");
    $("agenda-info").textContent = ag.ligada
      ? (ag.proxima ? "Próxima: " + dataHoraBr(ag.proxima) + (ag.ultima ? " · última: " + dataHoraBr(ag.ultima) : "") : "Toda segunda-feira e todo dia 1º, às 9h")
      : (ag.erro ? "Não consegui ler o agendamento do Windows." : "Nada roda sozinho enquanto estiver desligada.");
    $("agenda-botao").textContent = ag.ligada ? "Desligar captura semanal" : "Ligar captura semanal";
    $("agenda-botao").className = "btn " + (ag.ligada ? "btn-sec" : "btn-laranja");

    var st = $("robo-status"), r = ROBO.rodada || {};
    if (ROBO.rodando) {
      st.textContent = "Capturando agora… (começou " + dataHoraBr(r.inicio) + ")";
      st.className = "robo-status rodando";
    } else {
      st.textContent = r.fim ? "Última captura: " + dataHoraBr(r.fim) : "Ainda não houve captura.";
      st.className = "robo-status";
    }
    var ativas = ROBO.empresas.filter(function (e) { return e.config && e.config.ativo; }).length;
    var b = $("robo-rodar");
    b.textContent = ROBO.rodando ? "Capturando…" : "Capturar agora (" + ativas + (ativas === 1 ? " empresa)" : " empresas)");
    if (ROBO.rodando || !ativas) b.setAttribute("aria-disabled", "true"); else b.removeAttribute("aria-disabled");

    // avisos importantes
    var av = $("avisos-robo");
    av.textContent = "";
    if (ROBO.empresas.length && !ROBO.drive_ok) av.appendChild(el("p", { classe: "aviso-amarelo" }, [el("strong", { texto: "Google Drive fechado: " }), "não encontrei " + ROBO.drive + ". Abra o Google Drive para computador. Enquanto isso, os XML ficam em " + ROBO.pasta_xml + " e vão para o Drive na próxima captura."]));
    (ROBO.avisos_online || []).forEach(function (t) { av.appendChild(el("p", { classe: "aviso-amarelo", texto: t })); });
    var semPfx = ROBO.empresas.filter(function (e) { return e.config && e.config.ativo && e.config.nfse_acesso === "certificado" && !e.pfx && "pfx" in e; });
    if (semPfx.length) av.appendChild(el("p", { classe: "aviso-amarelo" }, [
      el("strong", { texto: "NFS-e: " }),
      "estas empresas estão marcadas para buscar a NFS-e pelo próprio certificado, mas o .pfx com a senha ainda não foi cadastrado (aba Certificados > Editar): " +
      semPfx.map(function (e) { return e.config.cliente + (e.config.codigo ? " (" + e.config.codigo + ")" : ""); }).join(", ") + "."
    ]));

    // certificado do escritório
    var sel = $("robo-escritorio"), atual = ROBO.cnpj_escritorio || "";
    if (document.activeElement !== sel) {
      sel.textContent = "";
      sel.appendChild(el("option", { value: "", texto: "Não usar (sem notas de saída)" }));
      ROBO.empresas.filter(function (e) { return !e.sem_certificado; }).forEach(function (e) {
        var o = el("option", { value: e.cnpj, texto: (e.config.cliente || e.titular) + " · " + cnpjFmt(e.cnpj) });
        if (e.cnpj === atual) o.selected = true;
        sel.appendChild(o);
      });
    }
    var ee = ROBO.escritorio_estado || {}, nt = ee.nfe_terceiros || {};
    $("escritorio-status").textContent = atual
      ? (nt.mensagem ? "Última consulta do escritório: " + (nt.ultima ? dataHoraBr(nt.ultima) + " · " : "") + nt.mensagem + (nt.baixados_total ? " · " + nt.baixados_total + " notas recebidas no total" : "") : "Ainda não consultou.")
      : "";

    var lista = robosFiltrados(), tb = $("robo-linhas");
    tb.textContent = "";
    lista.forEach(function (e) { tb.appendChild(linhaRobo(e)); });
    $("robo-tabela").hidden = !lista.length;
    $("robo-vazio").hidden = !!lista.length || !!ROBO.empresas.length;
    $("robo-contagem").textContent = ROBO.empresas.length
      ? lista.length + " de " + ROBO.empresas.length + " empresas · " + ativas + " com a captura ligada"
      : "";
    renderRelatorio();
    renderCompetencia();
  }

  // ------------------------------------------------------------ NFS-e por competência
  function moeda(v) { return Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function renderCompetencia() {
    var sel = $("comp-mes");
    if (!sel.options.length) {
      var d = DADOS.hoje ? new Date(Date.parse(DADOS.hoje + "T12:00:00Z")) : new Date();
      d.setUTCDate(1);
      for (var i = 1; i <= 12; i++) {
        d.setUTCMonth(d.getUTCMonth() - 1);
        var m = d.toISOString().slice(0, 7);
        sel.appendChild(el("option", { value: m, texto: m.slice(5) + "/" + m.slice(0, 4) }));
      }
    }
    var r = ROBO.competencia_rodada || {}, st = $("comp-status");
    if (ROBO.pedido_competencia) st.textContent = "Captura de competência pedida: o computador do escritório começa em alguns minutos.";
    else if (r.rodando) st.textContent = "Montando a competência " + String(r.comp || "").slice(5) + "/" + String(r.comp || "").slice(0, 4) + "… (começou " + dataHoraBr(r.inicio) + ")";
    else st.textContent = r.fim ? "Última competência montada: " + String(r.comp).slice(5) + "/" + String(r.comp).slice(0, 4) + " em " + dataHoraBr(r.fim) + "." : "Nenhuma competência montada ainda.";
  }
  $("comp-rodar").addEventListener("click", function () {
    var m = $("comp-mes").value;
    if (!m || !confirm("Capturar as NFS-e da competência " + m.slice(5) + "/" + m.slice(0, 4) + " de todas as empresas com a captura ligada?\n\nO pacote (ZIP + relatório) vai para a pasta de cada cliente no Drive.")) return;
    api("/api/robo/competencia", { competencia: m }).then(function () {
      toast("Captura da competência iniciada. Leva alguns minutos.");
      setTimeout(carregarRobo, 1500);
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); });
  });

  // ------------------------------------------------------------ relatório do mês
  var REL_COLS = [["saida", "NF-e emitidas"], ["entrada", "NF-e recebidas"], ["nfce", "NFC-e"], ["cte", "CT-e"],
    ["nfse_prestadas", "NFS-e prestadas"], ["nfse_tomadas", "NFS-e tomadas"]];
  function mesBr(m) { return m.slice(5, 7) + "/" + m.slice(0, 4); }
  function linhasRelatorio(mes) {
    return ROBO.empresas.filter(function (e) {
      var ms = (e.estado || {}).meses || {};
      return ms[mes] || (e.config && e.config.ativo);
    }).map(function (e) {
      var q = (((e.estado || {}).meses || {})[mes]) || {};
      var r = { nome: e.config.cliente || e.titular, codigo: e.config.codigo || "", so_resumo: q.so_resumo || 0, total: 0 };
      REL_COLS.forEach(function (c) { r[c[0]] = q[c[0]] || 0; r.total += r[c[0]]; });
      return r;
    }).sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt-BR"); });
  }
  function renderRelatorio() {
    var meses = {};
    ROBO.empresas.forEach(function (e) { Object.keys((e.estado || {}).meses || {}).forEach(function (m) { meses[m] = 1; }); });
    var lista = Object.keys(meses).sort().reverse(), sel = $("rel-mes"), atual = sel.value;
    if (!atual || lista.indexOf(atual) < 0) {
      var d = DADOS.hoje ? new Date(Date.parse(DADOS.hoje + "T12:00:00Z")) : new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1);
      var anterior = d.toISOString().slice(0, 7);
      atual = lista.indexOf(anterior) >= 0 ? anterior : (lista[0] || "");
    }
    sel.textContent = "";
    lista.forEach(function (m) { var o = el("option", { value: m, texto: mesBr(m) }); if (m === atual) o.selected = true; sel.appendChild(o); });
    var tb = $("rel-linhas"), tf = $("rel-total");
    tb.textContent = ""; tf.textContent = "";
    $("rel-vazio").hidden = !!lista.length;
    $("rel-tabela").hidden = !lista.length;
    $("rel-baixar").hidden = !lista.length;
    if (!atual) return;
    var soma = { total: 0 };
    linhasRelatorio(atual).forEach(function (r) {
      var tds = [el("td", { "data-rotulo": "Empresa" }, [el("span", { classe: "cli-nome", texto: r.nome }), el("span", { classe: "mini", texto: r.codigo ? "Código " + r.codigo : "Sem código" })])];
      REL_COLS.forEach(function (c) {
        soma[c[0]] = (soma[c[0]] || 0) + r[c[0]];
        var filhos = [String(r[c[0]])];
        if (c[0] === "entrada" && r.so_resumo) filhos.push(el("span", { classe: "mini", texto: "+" + r.so_resumo + " só resumo" }));
        tds.push(el("td", { "data-rotulo": c[1], classe: "num" }, filhos));
      });
      soma.total += r.total;
      tds.push(el("td", { "data-rotulo": "Total", classe: "num" }, [el("strong", { texto: String(r.total) })]));
      tb.appendChild(el("tr", null, tds));
    });
    var tot = [el("td", { "data-rotulo": "Empresa", texto: "Total de " + mesBr(atual) })];
    REL_COLS.forEach(function (c) { tot.push(el("td", { "data-rotulo": c[1], classe: "num", texto: String(soma[c[0]] || 0) })); });
    tot.push(el("td", { "data-rotulo": "Total", classe: "num", texto: String(soma.total) }));
    tf.appendChild(el("tr", null, tot));
  }
  $("rel-mes").addEventListener("change", renderRelatorio);
  $("rel-baixar").addEventListener("click", function () {
    var mes = $("rel-mes").value;
    if (!mes) return;
    var cel = function (v) { v = String(v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var linhas = [["Empresa", "Código"].concat(REL_COLS.map(function (c) { return c[1]; })).concat(["NF-e recebidas só resumo", "Total"]).join(";")];
    linhasRelatorio(mes).forEach(function (r) {
      linhas.push([cel(r.nome), r.codigo].concat(REL_COLS.map(function (c) { return r[c[0]]; })).concat([r.so_resumo, r.total]).join(";"));
    });
    var blob = new Blob(["﻿" + linhas.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var a = el("a", { href: URL.createObjectURL(blob), download: "relatorio-notas-" + mes + ".csv" });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  });

  function linhaRobo(e) {
    var cfg = e.config || {}, est = e.estado || {};
    var venc = e.vence_em ? diasAte(e.vence_em) : null;
    var certTd;
    if (e.sem_certificado) certTd = [el("span", { classe: "selo vencido", texto: "Não instalado" })];
    else certTd = [
      el("span", { classe: "selo " + (venc < 0 ? "vencido" : venc <= 7 ? "urgente" : venc <= 30 ? "atencao" : "ok"), texto: venc < 0 ? "Vencido" : "Vence " + dataBr(e.vence_em) }),
      e.ac ? el("span", { classe: "mini", texto: e.ac }) : null
    ];

    var cod = el("input", { type: "text", classe: "cod-input", inputmode: "numeric", maxlength: "10", placeholder: "código", "data-robo": "codigo", "data-cnpj": e.cnpj, "aria-label": "Código Domínio de " + cfg.cliente });
    cod.value = cfg.codigo || "";

    var botao = el("button", { type: "button", classe: "botao-captura", "data-robo": "ativo", "data-cnpj": e.cnpj, "aria-pressed": cfg.ativo ? "true" : "false", "aria-label": "Captura de " + cfg.cliente });
    botao.appendChild(el("span", { classe: "trilho", "aria-hidden": "true" }));
    botao.appendChild(document.createTextNode(cfg.ativo ? "Ligada" : "Desligada"));
    var sel = el("select", { "data-robo": "nfse_acesso", "data-cnpj": e.cnpj, "aria-label": "Acesso da NFS-e de " + cfg.cliente });
    [["procuracao", "Procuração da Staff"], ["certificado", "Certificado da empresa"]].forEach(function (o) {
      var op = el("option", { value: o[0], texto: o[1] });
      if ((cfg.nfse_acesso || "procuracao") === o[0]) op.selected = true;
      sel.appendChild(op);
    });
    var selNfse = el("label", { classe: "sel-nfse" }, [el("span", { texto: "NFS-e por" }), sel]);

    var linhas = [];
    [["nfe", "NF-e"], ["cte", "CT-e"], ["nfse", "NFS-e"]].forEach(function (p) {
      var s = est[p[0]];
      if (!s || !s.mensagem) return;
      linhas.push(el("span", { classe: "mini" + (s.erro ? " msg-erro" : ""), texto: p[1] + ": " + s.mensagem }));
    });
    if (e.pendente) linhas.unshift(el("span", { classe: "mini msg-erro", texto: "Mudança enviada: o computador do escritório aplica em alguns minutos." }));
    if (est.drive && est.drive.mensagem) linhas.push(el("span", { classe: "mini" + (est.drive.erro ? " msg-erro" : " msg-ok"), texto: "Drive: " + est.drive.mensagem }));
    var ultTd = est.ultima_rodada
      ? [dataHoraBr(est.ultima_rodada)].concat(linhas)
      : [el("span", { classe: "mini", texto: cfg.ativo ? "Ainda não capturou" : "—" })];

    var notas = [];
    [["nfe", "NF-e"], ["cte", "CT-e"], ["nfse", "NFS-e"]].forEach(function (p) {
      var s = est[p[0]];
      if (s && s.baixados_total) notas.push(el("span", { classe: "mini", texto: p[1] + ": " + s.baixados_total + (s.baixados_ultima ? " (+" + s.baixados_ultima + " na última)" : "") }));
    });
    if (est.ciencia_ok || est.ciencia_pendentes) notas.push(el("span", { classe: "mini", texto: "Ciência: " + (est.ciencia_ok || 0) + " feitas, " + (est.ciencia_pendentes || 0) + " na fila" }));
    if (est.ciencia_fora) notas.push(el("span", { classe: "mini", texto: est.ciencia_fora + " só em resumo (mais de 10 dias, fora do prazo da ciência)" }));
    if (!notas.length) notas.push(el("span", { classe: "mini", texto: "—" }));

    var fech = [], fe = est.fechamento || {};
    [["anterior", "Mês passado"], ["atual", "Este mês"]].forEach(function (p) {
      var f = fe[p[0]];
      if (!f || !f.mes) return;
      var partes = [];
      partes.push((f.entrada || 0) + " entrada" + (f.entrada === 1 ? "" : "s") + " completa" + (f.entrada === 1 ? "" : "s"));
      if (f.saida) partes.push(f.saida + " saída" + (f.saida === 1 ? "" : "s"));
      if (f.cte) partes.push(f.cte + " CT-e");
      if (f.nfse_prestadas || f.nfse_tomadas) partes.push(((f.nfse_prestadas || 0) + (f.nfse_tomadas || 0)) + " NFS-e");
      fech.push(el("span", { classe: "mini" }, [el("strong", { texto: p[1] + " (" + f.mes.slice(5) + "/" + f.mes.slice(0, 4) + "): " }), partes.join(" · ")]));
      if (f.so_resumo) fech.push(el("span", { classe: "mini msg-erro", texto: f.so_resumo + " só em resumo" + (f.so_resumo_fora ? " (" + f.so_resumo_fora + " fora do prazo da ciência: pedir o XML ao fornecedor)" : " (o XML completo ainda vai chegar)") }));
    });
    var comps = e.nfse_comp || {}, ultComp = Object.keys(comps).sort().pop();
    if (ultComp) {
      var c = comps[ultComp], cMes = ultComp.slice(5) + "/" + ultComp.slice(0, 4);
      if (c.erro) fech.push(el("span", { classe: "mini msg-erro", texto: "NFS-e " + cMes + ": erro ao montar (" + c.erro + ")" }));
      else {
        fech.push(el("span", { classe: "mini" }, [el("strong", { texto: "NFS-e " + cMes + ": " }),
          c.prestadas + " prestada" + (c.prestadas === 1 ? "" : "s") + " (R$ " + moeda(c.valor_prestadas) + ") · " +
          c.tomadas + " tomada" + (c.tomadas === 1 ? "" : "s") + (c.canceladas ? " · " + c.canceladas + " cancelada(s)" : "") + " · pacote do Sittax pronto"]));
        if (c.erro_captura) fech.push(el("span", { classe: "mini msg-erro", texto: "Atenção: " + c.erro_captura }));
      }
    }
    if (!fech.length) fech.push(el("span", { classe: "mini", texto: "—" }));

    return el("tr", null, [
      el("td", { "data-rotulo": "Empresa" }, [
        el("span", { classe: "cli-nome", texto: cfg.cliente || e.titular }),
        el("span", { classe: "mini", texto: "CNPJ " + cnpjFmt(e.cnpj) }),
        cod
      ]),
      el("td", { "data-rotulo": "Certificado" }, certTd),
      el("td", { "data-rotulo": "Captura" }, [botao, selNfse]),
      el("td", { "data-rotulo": "Última captura" }, ultTd),
      el("td", { "data-rotulo": "Notas baixadas" }, notas),
      el("td", { "data-rotulo": "Fechamento do mês" }, fech)
    ]);
  }

  function empresaRobo(cnpj) { return ROBO.empresas.filter(function (x) { return x.cnpj === cnpj; })[0]; }

  function salvarRobo(cnpj, mudanca, alvo) {
    var e = empresaRobo(cnpj);
    if (!e) return;
    var cfg = Object.assign({}, e.config, mudanca);
    api("/api/robo/salvar", Object.assign({ cnpj: cnpj }, cfg)).then(function () {
      e.config = cfg;
      if ("ativo" in mudanca) toast((cfg.ativo ? "Captura ligada para " : "Captura desligada para ") + cfg.cliente + ".");
      else if ("nfse_acesso" in mudanca) toast("NFS-e de " + cfg.cliente + ": " + (cfg.nfse_acesso === "certificado" ? "pelo certificado da empresa." : "pela procuração da Staff."));
      else toast("Código salvo.");
      renderRobo();
      var b = document.querySelector('.botao-captura[data-cnpj="' + cnpj + '"]');
      if (b && alvo && alvo.classList.contains("botao-captura")) b.focus();
    }).catch(function (err) { erroGeral("Erro: " + err.message + "."); });
  }

  $("robo-linhas").addEventListener("click", function (ev) {
    var b = ev.target.closest(".botao-captura");
    if (!b) return;
    var cnpj = b.getAttribute("data-cnpj"), e = empresaRobo(cnpj);
    var ligar = b.getAttribute("aria-pressed") !== "true";
    if (ligar && (e.sem_certificado || (e.vence_em && diasAte(e.vence_em) < 0))) {
      alert("O certificado desta empresa está vencido ou não está instalado no Windows. Instale o certificado novo antes de ligar a captura.");
      return;
    }
    if (ligar && !e.config.codigo) {
      if (!confirm("Esta empresa está sem código Domínio, então o robô não vai saber em qual pasta do Drive salvar (os XML ficam só neste computador).\n\nLigar mesmo assim? (Você pode informar o código depois.)")) return;
    }
    salvarRobo(cnpj, { ativo: ligar }, b);
  });
  $("robo-linhas").addEventListener("change", function (ev) {
    var t = ev.target;
    if (t.getAttribute("data-robo") === "nfse_acesso") { salvarRobo(t.getAttribute("data-cnpj"), { nfse_acesso: t.value }, t); return; }
    if (t.getAttribute("data-robo") !== "codigo") return;
    salvarRobo(t.getAttribute("data-cnpj"), { codigo: t.value.replace(/\D/g, "") }, t);
  });
  $("robo-busca").addEventListener("input", renderRobo);
  $("robo-filtro").addEventListener("change", renderRobo);

  $("robo-ligar-todas").addEventListener("click", function () {
    var n = ROBO.empresas.filter(function (e) { return !e.config.ativo && !e.sem_certificado && e.vence_em && diasAte(e.vence_em) >= 0; }).length;
    if (!n) { toast("Todas as empresas com certificado válido já estão com a captura ligada."); return; }
    if (!confirm("Ligar a captura de " + n + " empresa(s) com certificado válido?\n\nIsso inclui a ciência da operação automática das NF-e de entrada, em nome de cada cliente.")) return;
    api("/api/robo/ligar-todas", { ligar: true }).then(function (r) {
      toast("Captura ligada para " + r.mudadas + " empresa(s).");
      return carregarRobo();
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); });
  });

  $("robo-escritorio").addEventListener("change", function () {
    var v = this.value;
    api("/api/robo/escritorio", { cnpj: v }).then(function () {
      ROBO.cnpj_escritorio = v;
      toast(v ? "Certificado do escritório salvo." : "Notas de saída desligadas.");
      renderRobo();
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); });
  });

  $("agenda-botao").addEventListener("click", function () {
    var ligar = !(ROBO.agenda && ROBO.agenda.ligada);
    if (ligar && !confirm("Ligar a captura semanal?\n\nToda segunda-feira e todo dia 1º, às 9h (e de novo às 11h, 13h, 15h e 17h para terminar) o robô busca as notas das empresas com a captura ligada e salva no Google Drive.")) return;
    if (!ligar && !confirm("Desligar a captura semanal? O robô para de rodar sozinho (o botão Capturar agora continua funcionando).")) return;
    var b = this;
    b.setAttribute("aria-disabled", "true");
    api("/api/robo/agenda", { ligar: ligar }).then(function (r) {
      ROBO.agenda = r.agenda;
      toast(ligar ? "Captura ligada: toda segunda e todo dia 1º, às 9h." : "Captura semanal desligada.");
      renderRobo();
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); })
      .then(function () { b.removeAttribute("aria-disabled"); });
  });

  $("robo-rodar").addEventListener("click", function () {
    if (this.getAttribute("aria-disabled")) return;
    api("/api/robo/rodar", {}).then(function () {
      toast("Captura iniciada. Pode continuar usando o painel.");
      setTimeout(carregarRobo, 1200);
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); });
  });

  // ------------------------------------------------------------ carteira (Painel + Notas por empresa)
  var SETORES = { fiscal: "Fiscal", contabil: "Contábil", pessoal: "Pessoal", legal: "Legalização" };
  function mesCompetencia() {
    var m = ROBO.competencia_atual || "";
    return m ? m.slice(5) + "/" + m.slice(0, 4) : "do mês";
  }
  function digitos(s) { return String(s || "").replace(/\D/g, ""); }
  function primeiroNome(s) { return semAcento(String(s || "").trim().split(/\s+/)[0]); }

  // situação da empresa: o que o escritório marcou (ativa/suspensa/saiu) + a da Receita (preenchida pelo robô)
  var RF_SAI = ["BAIXADA", "NULA"];
  function rfTexto(rf) {
    if (rf === "CNPJ INVÁLIDO") return "CNPJ inválido";
    return rf ? rf.charAt(0) + rf.slice(1).toLowerCase() : "";
  }
  function dataBr(d) { return /^\d{4}-\d{2}-\d{2}/.test(d || "") ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : ""; }
  function situacaoEmpresa(e) {
    var rf = String(e.situacao_rf || "").toUpperCase(), sit = e.situacao || "ativa";
    var desde = dataBr(e.situacao_rf_data);
    var fora = sit === "saiu" || RF_SAI.indexOf(rf) >= 0 || e.ativo === false;
    var selos = [];
    if (sit === "suspensa") selos.push(["atencao", "Suspensa no escritório", "O escritório suspendeu o atendimento desta empresa."]);
    if (sit === "saiu") selos.push(["neutro", "Saiu do escritório", "Marcada como fora da carteira."]);
    if (rf && rf !== "ATIVA") selos.push([RF_SAI.indexOf(rf) >= 0 ? "neutro" : "erro", "Receita: " + rfTexto(rf),
      "Situação na Receita Federal" + (desde ? " desde " + desde : "") + "."]);
    return { fora: fora, suspensa: sit === "suspensa" || rf === "SUSPENSA", selos: selos };
  }

  // junta empresa + situação da NFS-e (robô) + certificado (lista de certificados)
  function linhasCarteira(incluirFora) {
    var porDoc = {}, porCod = {};
    DADOS.certificados.forEach(function (c) {
      var d = digitos(c.documento), atual;
      if (d) { atual = porDoc[d]; if (!atual || (c.vence_em || "") > (atual.vence_em || "")) porDoc[d] = c; }
      if (c.codigo) { atual = porCod[c.codigo]; if (!atual || (c.vence_em || "") > (atual.vence_em || "")) porCod[c.codigo] = c; }
    });
    var st = ROBO.nfse_status || {};
    return (DADOS.empresas || []).map(function (e) { return { e: e, s: situacaoEmpresa(e) }; })
      .filter(function (x) { return incluirFora ? x.s.fora : !x.s.fora; }).map(function (x) {
      var e = x.e, doc = digitos(e.cnpj), pj = doc.length === 14;
      var cert = porDoc[doc] || porCod[e.codigo] || null;
      var sit = cert ? situacao(cert) : "nao_cad";
      var n = pj ? st[doc] || null : null;
      var proc = !pj ? "nao_aplica" : n ? n.procuracao : "nao_testado";
      var nf = !pj ? "nao_aplica" : n ? n.nfse : "pendente";
      return {
        e: e, sitEmp: x.s, doc: doc, cert: cert, certSit: sit, nfse: n, proc: proc, nf: nf,
        pProc: proc === "pendente",
        pNfse: nf === "pendente" && proc !== "pendente",
        pCert: ["vencido", "urgente", "atencao"].indexOf(sit) >= 0,
        pSem: sit === "nao_cad" || sit === "sem_cert"
      };
    });
  }

  function respDe(l, setor) { return (l.e[setor] || "").trim(); }

  function renderCarteiraTudo() {
    if (!DADOS.empresas) return;
    renderPainel();
    renderCarteira();
  }

  function renderPainel() {
    var setor = $("pn-setor").value || "fiscal", L = linhasCarteira();
    var nP = 0, nN = 0, nC = 0, nS = 0, pessoas = {};
    L.forEach(function (l) {
      if (l.pProc) nP++; if (l.pNfse) nN++; if (l.pCert) nC++; if (l.pSem) nS++;
      var r = respDe(l, setor) || "Sem responsável";
      var p = pessoas[r] = pessoas[r] || { nome: r, n: 0, proc: 0, nfse: 0, cert: 0 };
      p.n++; if (l.pProc) p.proc++; if (l.pNfse) p.nfse++; if (l.pCert) p.cert++;
    });
    $("pn-n-proc").textContent = nP;
    $("pn-n-nfse").textContent = nN;
    $("pn-n-cert").textContent = nC;
    $("pn-n-semcert").textContent = nS;
    $("pn-t-nfse").textContent = "com NFS-e de " + mesCompetencia() + " pendente";
    $("pn-th-nfse").textContent = "NFS-e " + mesCompetencia() + " pendente";
    var nSusp = L.filter(function (l) { return l.sitEmp.suspensa; }).length;
    $("pn-frase").textContent = L.length + " empresas no escritório" + (nSusp ? " (" + nSusp + " suspensa" + (nSusp > 1 ? "s" : "") + ")" : "") +
      ". Clique num número ou num responsável para ver a lista.";
    var tb = $("pn-pessoas");
    tb.textContent = "";
    Object.keys(pessoas).sort(function (a, b) { return pessoas[b].n - pessoas[a].n; }).forEach(function (k) {
      var p = pessoas[k];
      var cel = function (v, rot) { return el("td", { "data-rotulo": rot, classe: "num" + (v ? " tem" : "") }, [String(v)]); };
      var b = el("button", { type: "button", classe: "btn btn-acao", "data-pessoa": p.nome === "Sem responsável" ? "" : p.nome, texto: "Ver empresas" });
      b.setAttribute("aria-label", "Ver as empresas de " + p.nome);
      tb.appendChild(el("tr", null, [
        el("td", { "data-rotulo": "Responsável" }, [el("span", { classe: "cli-nome", texto: p.nome })]),
        cel(p.n, "Empresas"), cel(p.proc, "Sem procuração"), cel(p.nfse, "NFS-e pendente"), cel(p.cert, "Certificado a resolver"),
        el("td", null, [b])
      ]));
    });
  }

  function irParaCarteira(filtro, pessoa) {
    $("ct-setor").value = $("pn-setor").value || "fiscal";
    preencherResponsaveis();
    if (pessoa !== undefined) $("ct-resp").value = pessoa;
    if (filtro !== undefined) $("ct-filtro").value = filtro;
    mostrarAba("clientes");
    renderCarteira();
  }
  document.querySelectorAll("[data-ir-filtro]").forEach(function (b) {
    b.addEventListener("click", function () { irParaCarteira(b.getAttribute("data-ir-filtro"), ""); });
  });
  $("pn-pessoas").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-pessoa]");
    if (b) irParaCarteira("", b.getAttribute("data-pessoa"));
  });
  $("pn-setor").addEventListener("change", renderPainel);

  var RESP_INICIAL = false;
  function preencherResponsaveis() {
    var setor = $("ct-setor").value || "fiscal", sel = $("ct-resp"), atual = sel.value, nomes = {};
    (DADOS.empresas || []).forEach(function (e) { if ((e[setor] || "").trim()) nomes[e[setor].trim()] = 1; });
    sel.textContent = "";
    sel.appendChild(el("option", { value: "", texto: "Todos" }));
    Object.keys(nomes).sort(function (a, b) { return a.localeCompare(b, "pt-BR"); }).forEach(function (n) { sel.appendChild(el("option", { value: n, texto: n })); });
    if (!RESP_INICIAL && window.PAINEL_USUARIO) {   // abre já nas empresas de quem entrou
      var eu = primeiroNome(window.PAINEL_USUARIO);
      Object.keys(nomes).forEach(function (n) { if (primeiroNome(n) === eu) atual = n; });
      RESP_INICIAL = true;
    }
    sel.value = nomes[atual] ? atual : "";
    var dl = $("lista-equipe");
    dl.textContent = "";
    var todos = {};
    (DADOS.empresas || []).forEach(function (e) { ["fiscal", "contabil", "pessoal", "legal"].forEach(function (k) { if (e[k]) todos[e[k]] = 1; }); });
    Object.keys(todos).sort().forEach(function (n) { dl.appendChild(el("option", { value: n })); });
  }

  var PROC_TXT = { ok: ["ok", "Com procuração"], pendente: ["pendente", "Pendente"], erro: ["erro", "Erro na consulta"],
    nao_testado: ["neutro", "Ainda não testada"], nao_aplica: ["neutro", "Pessoa física"] };
  var NFSE_TXT = { disponivel: ["ok", "No Drive"], sem_notas: ["neutro", "Sem notas no mês"], so_local: ["atencao", "Sem pasta no Drive"],
    pendente: ["pendente", "Pendente"], nao_aplica: ["neutro", "—"] };

  function chip(par, titulo) {
    var c = el("span", { classe: "chip chip-" + par[0], texto: par[1] });
    if (titulo) c.title = titulo;
    return c;
  }

  function renderCarteira() {
    if (!DADOS.empresas) return;
    if (!$("ct-resp").options.length || $("ct-resp").getAttribute("data-setor") !== $("ct-setor").value) {
      preencherResponsaveis();
      $("ct-resp").setAttribute("data-setor", $("ct-setor").value);
    }
    var setor = $("ct-setor").value || "fiscal", resp = $("ct-resp").value, f = $("ct-filtro").value;
    var busca = semAcento($("ct-busca").value).trim(), dig = busca.replace(/\D/g, "");
    $("ct-th-nfse").textContent = "NFS-e " + mesCompetencia();
    var total = linhasCarteira().length, L = linhasCarteira(f === "fora");
    L = L.filter(function (l) {
      if (resp && respDe(l, setor) !== resp) return false;
      if (f === "suspensas" && !l.sitEmp.selos.length) return false;
      if (f === "pendencias" && !(l.pProc || l.pNfse || l.pCert)) return false;
      if (f === "procuracao" && !l.pProc) return false;
      if (f === "nfse" && !l.pNfse) return false;
      if (f === "certificado" && !l.pCert) return false;
      if (f === "semcert" && !l.pSem) return false;
      if (busca) {
        var ok = semAcento(l.e.nome + " " + l.e.codigo).indexOf(busca) >= 0;
        if (!ok && dig.length >= 3) ok = l.doc.indexOf(dig) >= 0 || l.e.codigo === dig;
        if (!ok) return false;
      }
      return true;
    }).sort(function (a, b) {
      var pa = (a.pProc || a.pNfse || a.pCert) ? 0 : 1, pb = (b.pProc || b.pNfse || b.pCert) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return Number(a.e.codigo) - Number(b.e.codigo);
    });
    var tb = $("ct-linhas");
    tb.textContent = "";
    var online = !!window.PAINEL_API;
    L.forEach(function (l) {
      var e = l.e, n = l.nfse;
      var outros = ["fiscal", "contabil", "pessoal", "legal"].filter(function (k) { return k !== setor; })
        .map(function (k) { return SETORES[k] + ": " + (e[k] || "—"); }).join(" · ");
      var resps = el("span", { classe: "resps", title: outros }, [
        el("span", { classe: "resp-atual", texto: e[setor] || "Sem responsável" }),
        el("span", { classe: "mini", texto: SETORES[setor] })
      ]);
      var nfTit = n ? (n.prestadas + " prestada(s) e " + n.tomadas + " tomada(s)" + (n.canceladas ? ", " + n.canceladas + " cancelada(s)" : "")) : "";
      var nfCel = [chip(NFSE_TXT[l.nf] || NFSE_TXT.pendente, nfTit)];
      if (n && l.nf === "disponivel") nfCel.push(el("span", { classe: "mini", texto: nfTit }));
      var procCel = [chip(PROC_TXT[l.proc] || PROC_TXT.nao_testado, n ? n.mensagem : "")];
      if (l.proc === "pendente") procCel.push(el("span", { classe: "mini", texto: "Pedir no e-CAC: procuração para o CNPJ da Staff com o serviço NFS-e" }));
      if (l.proc === "erro" && n) procCel.push(el("span", { classe: "mini", texto: n.mensagem }));
      var certCel = l.cert
        ? [el("span", { classe: "selo " + l.certSit, texto: textoSituacao(l.cert) })]
        : [el("span", { classe: "selo nao_cad", texto: "Não cadastrado" })];
      var acoes = [];
      if (online) {
        var b = el("button", { type: "button", classe: "btn btn-acao", "data-empresa": e.codigo, texto: "Editar" });
        b.setAttribute("aria-label", "Editar responsáveis e situação de " + e.nome);
        acoes.push(b);
      }
      var nomeB = el("button", { type: "button", classe: "link-ficha", "data-ficha": e.codigo, texto: e.nome });
      nomeB.setAttribute("aria-label", "Abrir a ficha de " + e.nome);
      var empCel = [nomeB,
        el("span", { classe: "mini", texto: "Código " + e.codigo + (l.doc ? " · " + (l.doc.length === 14 ? cnpjFmt(l.doc) : "CPF ***." + l.doc.slice(3, 6) + "." + l.doc.slice(6, 9) + "-**") : "") })];
      if (l.sitEmp.selos.length) {
        empCel.push(el("span", { classe: "selos-emp" }, l.sitEmp.selos.map(function (x) { return chip([x[0], x[1]], x[2]); })));
      }
      tb.appendChild(el("tr", { classe: (l.pProc || l.pNfse || l.pCert) ? "com-pendencia" : "" }, [
        el("td", { "data-rotulo": "Empresa" }, empCel),
        el("td", { "data-rotulo": "Responsável" }, [resps]),
        el("td", { "data-rotulo": "Procuração" }, procCel),
        el("td", { "data-rotulo": "NFS-e " + mesCompetencia() }, nfCel),
        el("td", { "data-rotulo": "Certificado" }, certCel),
        el("td", null, acoes)
      ]));
    });
    $("ct-tabela").hidden = !L.length;
    $("ct-contagem").textContent = f === "fora" ? L.length + " empresa(s) fora da carteira (não entram nas " + total + " do escritório)"
      : L.length === total ? total + " empresas" : "Mostrando " + L.length + " de " + total + " empresas";
  }
  ["ct-resp", "ct-filtro"].forEach(function (id) { $(id).addEventListener("change", renderCarteira); });
  $("ct-setor").addEventListener("change", function () { $("ct-resp").value = ""; renderCarteira(); });
  $("ct-busca").addEventListener("input", renderCarteira);

  // ficha do cliente: tudo o que o painel sabe da empresa, num lugar só
  function linhaDaEmpresa(cod) {
    return linhasCarteira().concat(linhasCarteira(true)).filter(function (l) { return l.e.codigo === cod; })[0] || null;
  }
  function fichaItem(rot, valor) {
    return el("div", { classe: "fc-item" }, [el("dt", { texto: rot }), el("dd", null, Array.isArray(valor) ? valor : [valor])]);
  }
  function abrirFicha(cod) {
    var l = linhaDaEmpresa(cod);
    if (!l) return;
    var e = l.e, n = l.nfse, doc = l.doc;
    $("dlg-cliente-tit").textContent = e.nome;
    $("fc-sub").textContent = "Código " + e.codigo + (doc ? " · " + (doc.length === 14 ? "CNPJ " + cnpjFmt(doc) : "Pessoa física (CPF)") : " · sem CNPJ");
    var sit = l.sitEmp.selos.length ? l.sitEmp.selos.map(function (x) { return chip([x[0], x[1]], x[2]); })
      : [chip(["ok", "Ativa no escritório"])];
    var rf = String(e.situacao_rf || "").toUpperCase();
    var rfTxt = rf ? rfTexto(rf) + (e.situacao_rf_data ? " desde " + dataBr(e.situacao_rf_data) : "") : "ainda não consultada";
    var nfTxt = n ? n.prestadas + " prestada(s) e " + n.tomadas + " tomada(s)" + (n.canceladas ? ", " + n.canceladas + " cancelada(s)" : "") : "";
    var cert = l.cert;
    var certVal = cert ? [el("span", { classe: "selo " + l.certSit, texto: textoSituacao(cert) }),
      el("span", { classe: "mini", texto: [cert.tipo, cert.vence_em ? "vence em " + dataBr(cert.vence_em) : "", cert.responsavel ? "responsável: " + cert.responsavel : ""].filter(Boolean).join(" · ") })]
      : [el("span", { classe: "selo nao_cad", texto: "Não cadastrado" })];
    var corpo = $("fc-corpo");
    corpo.textContent = "";
    corpo.appendChild(el("h3", { classe: "fc-tit", texto: "Situação" }));
    corpo.appendChild(el("dl", { classe: "fc-grade" }, [
      fichaItem("No escritório", sit),
      fichaItem("Na Receita Federal", rfTxt)
    ]));
    corpo.appendChild(el("h3", { classe: "fc-tit", texto: "Responsáveis" }));
    corpo.appendChild(el("dl", { classe: "fc-grade" }, ["fiscal", "contabil", "pessoal", "legal"].map(function (k) {
      return fichaItem(SETORES[k], e[k] || "Sem responsável");
    })));
    corpo.appendChild(el("h3", { classe: "fc-tit", texto: "Notas e certificado" }));
    corpo.appendChild(el("dl", { classe: "fc-grade" }, [
      fichaItem("Procuração para a Staff (NFS-e)", [chip(PROC_TXT[l.proc] || PROC_TXT.nao_testado)].concat(
        l.proc === "pendente" ? [el("span", { classe: "mini", texto: "Pedir no e-CAC: procuração para o CNPJ da Staff com o serviço NFS-e" })]
          : (n && n.mensagem && l.proc === "erro") ? [el("span", { classe: "mini", texto: n.mensagem })] : [])),
      fichaItem(ROBO.competencia_atual ? "NFS-e de " + mesCompetencia() : "NFS-e do mês", [chip(NFSE_TXT[l.nf] || NFSE_TXT.pendente)].concat(nfTxt ? [el("span", { classe: "mini", texto: nfTxt })] : [])),
      fichaItem("Certificado digital", certVal)
    ]));
    $("fc-editar").hidden = !window.PAINEL_API;
    $("fc-editar").setAttribute("data-empresa", e.codigo);
    $("dlg-cliente").showModal();
  }
  $("ct-linhas").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-ficha]");
    if (b) abrirFicha(b.getAttribute("data-ficha"));
  });
  $("fc-editar").addEventListener("click", function () {
    var cod = this.getAttribute("data-empresa");
    $("dlg-cliente").close();
    abrirEdicao(cod);
  });

  // editar empresa (responsáveis) — só na versão online, onde a lista fica guardada
  var EMP_EDIT = null;
  $("ct-linhas").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-empresa]");
    if (b) abrirEdicao(b.getAttribute("data-empresa"));
  });
  function abrirEdicao(cod) {
    EMP_EDIT = (DADOS.empresas || []).filter(function (e) { return e.codigo === cod; })[0];
    if (!EMP_EDIT) return;
    ["codigo", "nome", "cnpj", "fiscal", "contabil", "pessoal", "legal"].forEach(function (k) { $("em-" + k).value = EMP_EDIT[k] || ""; });
    $("em-codigo").readOnly = true;
    var temSit = "situacao" in EMP_EDIT;   // só existe depois do SQL 10
    $("em-situacao-campo").hidden = !temSit;
    $("em-situacao").value = EMP_EDIT.situacao || "ativa";
    var rf = String(EMP_EDIT.situacao_rf || "").toUpperCase(), desde = dataBr(EMP_EDIT.situacao_rf_data);
    $("em-receita").textContent = !temSit ? "" : rf
      ? "Na Receita Federal: " + rfTexto(rf) + (desde ? " desde " + desde : "") + "." + (RF_SAI.indexOf(rf) >= 0 ? " Por isso ela não aparece na lista do escritório." : "")
      : "Situação na Receita: ainda não consultada (o computador do escritório consulta sozinho, uma vez por semana).";
    $("em-receita").hidden = !temSit;
    $("dlg-empresa-tit").textContent = "Empresa " + EMP_EDIT.codigo;
    $("erro-empresa").hidden = true;
    $("dlg-empresa").showModal();
    $("em-fiscal").focus();
  }
  $("form-empresa").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var item = {};
    ["codigo", "nome", "cnpj", "fiscal", "contabil", "pessoal", "legal"].forEach(function (k) { item[k] = $("em-" + k).value.trim(); });
    item.cnpj = digitos(item.cnpj);
    if (!$("em-situacao-campo").hidden) item.situacao = $("em-situacao").value;
    var erro = !/^\d{1,10}$/.test(item.codigo) ? "Informe o código Domínio (só números)." : !item.nome ? "Informe o nome da empresa." :
      (item.cnpj && item.cnpj.length !== 11 && item.cnpj.length !== 14) ? "CNPJ deve ter 14 números (ou CPF, 11)." : "";
    if (erro) { $("erro-empresa").textContent = erro; $("erro-empresa").hidden = false; return; }
    $("btn-salvar-empresa").setAttribute("aria-disabled", "true");
    api("/api/empresa/salvar", { empresa: item }).then(function () {
      $("dlg-empresa").close();
      toast("Empresa " + item.codigo + " salva.");
      return carregar();
    }).catch(function (e) { $("erro-empresa").textContent = e.message.charAt(0).toUpperCase() + e.message.slice(1) + "."; $("erro-empresa").hidden = false; })
      .then(function () { $("btn-salvar-empresa").removeAttribute("aria-disabled"); });
  });

  // ------------------------------------------------------------ aba NFS-e (por competência)
  var NF = { empresas: [], competencias: [], rodada: {}, pedidos: [] }, nfTimer = null, NF_RESP_INICIAL = false;
  var NF_SIT = {
    baixado: ["ok", "Baixado"], so_local: ["atencao", "Baixado · falta ir ao Drive"], incompleto: ["atencao", "Baixado com aviso"],
    sem_notas: ["neutro", "Sem notas no mês"], fila: ["azul", "Na fila"], andamento: ["azul chip-andamento", "Buscando agora"],
    nao_buscado: ["neutro", "Ainda não buscado"], sem_procuracao: ["pendente", "Sem procuração"], erro: ["erro", "Erro na busca"]
  };
  var NF_GRUPO = { baixado: "com_notas", so_local: "com_notas", incompleto: "com_notas", sem_notas: "sem_notas",
    fila: "fila", andamento: "fila", nao_buscado: "fila", sem_procuracao: "atencao", erro: "atencao" };
  function nfComp(c) { return /^\d{4}-\d{2}$/.test(c || "") ? c.slice(5) + "/" + c.slice(0, 4) : (c || "–"); }
  function nfRs(v) { return "R$ " + moeda(v); }
  function nfDadosComp(e) { return (e.comp && e.comp[$("nf-comp").value]) || { situacao: "nao_buscado" }; }
  function nfGrupo(c) {   // "baixado" com 0 notas = sem notas
    var g = NF_GRUPO[c.situacao] || "fila";
    if (g === "com_notas" && !(c.prestadas || c.tomadas)) g = "sem_notas";
    return g;
  }
  function nfIss(c) { return Number(c.iss_a_pagar || 0); }
  function nfFiscal(e) {   // responsável atualizado na lista de empresas (editável no site); senão o que veio do robô
    var x = (DADOS.empresas || []).filter(function (d) { return digitos(d.cnpj) === e.cnpj; })[0];
    return ((x && x.fiscal) || e.fiscal || "").trim();
  }

  function carregarNfse() {
    clearTimeout(nfTimer);
    return api("/api/nfse").then(function (j) {
      NF = { empresas: j.empresas || [], competencias: j.competencias || [], rodada: j.rodada || {}, pedidos: j.pedidos || [],
             atual: j.competencia_atual || "", sincronizado_em: j.sincronizado_em || "", erro: j.erro || "" };
      preencherFiltrosNfse();
      renderNfse();
      if (ABA === "nfse") nfTimer = setTimeout(carregarNfse, NF.rodada.rodando ? 20000 : 60000);
    }).catch(function (e) { $("nf-frase").textContent = "Não consegui carregar: " + e.message; });
  }

  function preencherFiltrosNfse() {
    var sel = $("nf-comp"), atual = sel.value;
    var comps = NF.competencias.slice();
    if (NF.atual && comps.indexOf(NF.atual) < 0) comps.push(NF.atual);
    comps.sort().reverse();
    sel.textContent = "";
    comps.forEach(function (c) { sel.appendChild(el("option", { value: c, texto: nfComp(c) })); });
    sel.value = comps.indexOf(atual) >= 0 ? atual : (NF.rodada.rodando && NF.rodada.comp) || comps[0] || "";
    var rs = $("nf-resp"), r0 = rs.value, nomes = {};
    NF.empresas.forEach(function (e) { var f = nfFiscal(e); if (f) nomes[f] = 1; });
    while (rs.options.length > 1) rs.remove(1);
    Object.keys(nomes).sort().forEach(function (n) { rs.appendChild(el("option", { value: n, texto: n })); });
    rs.appendChild(el("option", { value: "-", texto: "Sem responsável" }));
    rs.value = r0;
    if (!NF_RESP_INICIAL && window.PAINEL_USUARIO) {   // abre nas empresas de quem entrou (se for do Fiscal)
      NF_RESP_INICIAL = true;
      var eu = primeiroNome(window.PAINEL_USUARIO);
      Object.keys(nomes).forEach(function (n) { if (primeiroNome(n) === eu) rs.value = n; });
    }
  }

  function nfFiltradas() {
    var resp = $("nf-resp").value, sit = $("nf-situacao").value, tipo = $("nf-tipo").value;
    var busca = semAcento($("nf-busca").value.trim()), dig = busca.replace(/\D/g, "");
    return NF.empresas.filter(function (e) {
      var c = nfDadosComp(e), f = nfFiscal(e);
      if (resp === "-" ? f : (resp && f !== resp)) return false;
      if (sit === "iss" ? !(nfIss(c) > 0) : (sit && nfGrupo(c) !== sit)) return false;
      if (tipo === "P" && !c.prestadas) return false;
      if (tipo === "T" && !c.tomadas) return false;
      if (busca && semAcento(e.codigo + " " + e.nome).indexOf(busca) < 0 && !(dig.length >= 4 && e.cnpj.indexOf(dig) >= 0)) return false;
      return true;
    });
  }

  function renderNfse() {
    var comp = $("nf-comp").value, rod = NF.rodada || {};
    var cont = { com_notas: 0, sem_notas: 0, fila: 0, atencao: 0, iss: 0 }, tot = { p: 0, t: 0, pv: 0, tv: 0, iss: 0 };
    NF.empresas.forEach(function (e) {
      var c = nfDadosComp(e);
      cont[nfGrupo(c)]++;
      if (nfIss(c) > 0) { cont.iss++; tot.iss += nfIss(c); }
      tot.p += c.prestadas || 0; tot.t += c.tomadas || 0; tot.pv += c.valor_prestadas || 0; tot.tv += c.valor_tomadas || 0;
    });
    Object.keys(cont).forEach(function (k) { $("nf-n-" + k).textContent = cont[k]; });
    $("nf-tot-p").textContent = tot.p.toLocaleString("pt-BR");
    $("nf-tot-pv").textContent = nfRs(tot.pv);
    $("nf-tot-t").textContent = tot.t.toLocaleString("pt-BR");
    $("nf-tot-tv").textContent = nfRs(tot.tv);
    $("nf-tot-iss").textContent = nfRs(tot.iss);
    // andamento da busca
    var rodandoAqui = rod.rodando && rod.comp === comp;
    $("nf-andamento").hidden = !rodandoAqui;
    if (rodandoAqui) {
      var feitas = rod.total ? (rod.feitas || 0) : (cont.com_notas + cont.sem_notas + cont.atencao);
      var total = rod.total || NF.empresas.length;
      var agora = rod.atual && NF.empresas.filter(function (e) { return e.cnpj === rod.atual; })[0];
      $("nf-and-tit").textContent = "Buscando " + nfComp(comp) + ": " + feitas + " de " + total + " empresas.";
      $("nf-and-det").textContent = (agora ? "Agora: " + agora.codigo + " " + agora.nome + ". " : "") +
        "Começou às " + String(rod.inicio || "").slice(11, 16) + ". A tela se atualiza sozinha.";
      $("nf-and-barra").max = total || 1;
      $("nf-and-barra").value = feitas;
    }
    var pedido = NF.pedidos.indexOf(comp) >= 0;
    $("nf-frase").textContent = NF.erro ? "Erro no resumo: " + NF.erro :
      pedido ? "Busca de " + nfComp(comp) + " pedida: o computador do escritório começa em até 5 minutos." :
      rodandoAqui ? "Busca em andamento." :
      (rod.fim && rod.comp ? "Última busca completa: " + nfComp(rod.comp) + ", terminou em " + dataHoraBr(rod.fim) + "." : "") +
      (NF.sincronizado_em ? " Dados enviados pelo computador do escritório em " + dataHoraBr(new Date(NF.sincronizado_em).toLocaleString("sv").replace(" ", "T")) + "." : "");
    $("nf-buscar").disabled = !!(pedido || rod.rodando);
    $("nf-buscar").textContent = rod.rodando ? "Busca em andamento…" : pedido ? "Busca pedida" : "Buscar " + nfComp(comp) + " de novo";
    Array.prototype.forEach.call(document.querySelectorAll("[data-nf-filtro]"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-nf-filtro") === $("nf-situacao").value ? "true" : "false");
    });
    // tabela
    var lista = nfFiltradas(), tb = $("nf-linhas");
    lista.sort(function (a, b) {   // quem precisa de atenção e quem tem notas primeiro
      var ordem = { atencao: 0, com_notas: 1, fila: 2, sem_notas: 3 };
      var ca = nfDadosComp(a), cb = nfDadosComp(b);
      return (ordem[nfGrupo(ca)] - ordem[nfGrupo(cb)]) || ((Number(a.codigo) || 9e9) - (Number(b.codigo) || 9e9));
    });
    tb.textContent = "";
    lista.forEach(function (e) {
      var c = nfDadosComp(e), s = NF_SIT[c.situacao] || ["neutro", c.situacao];
      var sit = el("td", { "data-rotulo": "Situação" }, [el("span", { classe: "chip chip-" + s[0], texto: s[1] })]);
      if (c.situacao === "sem_procuracao") sit.firstChild.title = "O cliente precisa dar procuração eletrônica à Staff (e-CAC) para o robô baixar as notas.";
      else if (c.mensagem) sit.appendChild(el("span", { classe: "mini", texto: c.mensagem }));
      if (c.gerado_em && NF_GRUPO[c.situacao] !== "fila") sit.appendChild(el("span", { classe: "mini", texto: "em " + dataHoraBr(c.gerado_em) }));
      function num(q, v) {
        return q ? [el("strong", { texto: q + (q === 1 ? " nota" : " notas") }), el("span", { classe: "mini", texto: nfRs(v) })]
                 : [el("span", { classe: "zero", texto: "–" })];
      }
      var iss = el("td", { classe: "nf-num", "data-rotulo": "ISS fora do DAS" });
      if (nfIss(c) > 0) {
        iss.appendChild(el("strong", { texto: nfRs(c.iss_a_pagar) }));
        var det = [];
        if (c.iss_guia) det.push("guia " + nfRs(c.iss_guia));
        if (c.iss_retido_recolher) det.push("retido " + nfRs(c.iss_retido_recolher));
        iss.appendChild(el("span", { classe: "mini", texto: det.join(" · ") }));
      } else if (c.simples_base) iss.appendChild(el("span", { classe: "mini", texto: "Simples: vai no DAS" }));
      else iss.appendChild(el("span", { classe: "zero", texto: "–" }));
      if (c.iss_conferir) iss.appendChild(el("span", { classe: "mini", texto: "⚠️ " + c.iss_conferir + " nota(s) sem ISS: conferir" }));
      var acoes = el("td", { classe: "acoes" });
      if (c.prestadas || c.tomadas) acoes.appendChild(el("button", { type: "button", classe: "btn btn-acao principal", "data-nf-ver": e.cnpj, texto: "Ver notas" }));
      var resp = nfFiscal(e);
      tb.appendChild(el("tr", { classe: nfGrupo(c) === "atencao" ? "nf-atencao" : "" }, [
        el("td", { "data-rotulo": "Empresa" }, [el("strong", { texto: (e.codigo || "?") + " " }), document.createTextNode(e.nome || ""),
          el("span", { classe: "mini", texto: cnpjFmt(e.cnpj) + (resp ? " · Fiscal: " + resp : "") })]),
        sit,
        el("td", { classe: "nf-num", "data-rotulo": "Prestadas" }, num(c.prestadas, c.valor_prestadas)),
        el("td", { classe: "nf-num", "data-rotulo": "Tomadas" }, num(c.tomadas, c.valor_tomadas)),
        iss, acoes
      ]));
    });
    $("nf-contagem").textContent = lista.length + " de " + NF.empresas.length + " empresas · competência " + nfComp(comp);
    $("nf-vazio").hidden = lista.length > 0;
  }

  function nfBaixar(nome, linhas) {   // planilha CSV (abre no Excel)
    var txt = "﻿" + linhas.map(function (l) {
      return l.map(function (v) { v = v === null || v === undefined ? "" : String(v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(";");
    }).join("\r\n");
    var a = el("a", { href: URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" })), download: nome });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }
  function br(v) { return Number(v || 0).toFixed(2).replace(".", ","); }

  $("nf-planilha").addEventListener("click", function () {
    var comp = $("nf-comp").value;
    var linhas = [["Código", "Empresa", "CNPJ", "Responsável Fiscal", "Situação", "Prestadas (qtd)", "Prestadas (R$)", "Tomadas (qtd)",
                   "Tomadas (R$)", "Canceladas", "ISS a pagar fora do DAS", "ISS em guia", "ISS retido a recolher", "Base Simples (ISS no DAS)", "Atualizado em"]];
    nfFiltradas().forEach(function (e) {
      var c = nfDadosComp(e);
      linhas.push([e.codigo, e.nome, cnpjFmt(e.cnpj), nfFiscal(e), (NF_SIT[c.situacao] || [0, c.situacao])[1], c.prestadas || 0, br(c.valor_prestadas),
                   c.tomadas || 0, br(c.valor_tomadas), c.canceladas || 0, br(c.iss_a_pagar), br(c.iss_guia), br(c.iss_retido_recolher),
                   br(c.simples_base), c.gerado_em ? dataHoraBr(c.gerado_em) : ""]);
    });
    nfBaixar("NFS-e " + comp.slice(5) + "-" + comp.slice(0, 4) + " resumo.csv", linhas);
  });

  $("nf-buscar").addEventListener("click", function () {
    var comp = $("nf-comp").value;
    if (!confirm("Buscar de novo as NFS-e de " + nfComp(comp) + " de todas as empresas?\n\nLeva cerca de 1 hora. As notas já baixadas não se perdem: só entram as novas.")) return;
    api("/api/robo/competencia", { competencia: comp }).then(function () {
      toast(window.PAINEL_API ? "Pedido enviado. O computador do escritório começa em até 5 minutos." : "Busca iniciada.");
      return carregarNfse();
    }).catch(function (e) { erroGeral(e.message); });
  });

  // janela "Ver notas"
  var NFD = { linhas: [], tipo: "", emp: null, comp: "" };
  var NFD_RET = { "1": "Não retido", "2": "Retido pelo tomador", "3": "Retido pelo intermediário" };
  var NFD_SIT = { N: "Normal", C: "Cancelada", S: "Substituída" };
  function renderNfd() {
    var tb = $("nfd-linhas"), soma = { v: 0, i: 0, n: 0 };
    tb.textContent = "";
    var linhas = NFD.linhas.filter(function (l) { return !NFD.tipo || l[0] === NFD.tipo; });
    linhas.forEach(function (l) {
      if (l[9] === "N") { soma.v += l[5]; soma.i += l[6]; soma.n++; }
      tb.appendChild(el("tr", { classe: l[9] === "N" ? "" : "cancelada" }, [
        el("td", { "data-rotulo": "Tipo", texto: l[0] === "P" ? "Prestada" : "Tomada" }),
        el("td", { "data-rotulo": "Nº", texto: l[1] }),
        el("td", { "data-rotulo": "Emissão", texto: dataBr(l[2]) }),
        el("td", { "data-rotulo": l[0] === "P" ? "Cliente (tomador)" : "Fornecedor (prestador)" }, [document.createTextNode(l[4] || "—"), el("span", { classe: "mini", texto: l[3] || "" })]),
        el("td", { classe: "nf-num", "data-rotulo": "Valor", texto: nfRs(l[5]) }),
        el("td", { classe: "nf-num", "data-rotulo": "ISS", texto: l[6] ? nfRs(l[6]) : "–" }),
        el("td", { "data-rotulo": "Retenção", texto: (NFD_RET[l[7]] || "") + (l[8] ? " · " + l[8] : "") }),
        el("td", { "data-rotulo": "Situação", texto: NFD_SIT[l[9]] || l[9] })
      ]));
    });
    if (linhas.length) {
      tb.appendChild(el("tr", {}, [el("td", { colspan: "4", texto: "Total das válidas (" + soma.n + ")" }),
        el("td", { classe: "nf-num", texto: nfRs(soma.v) }), el("td", { classe: "nf-num", texto: nfRs(soma.i) }), el("td", { colspan: "2" })]));
      tb.lastChild.className = "nfd-total";
    }
    Array.prototype.forEach.call(document.querySelectorAll("[data-nfd-tipo]"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-nfd-tipo") === NFD.tipo ? "true" : "false");
    });
    $("nfd-csv").disabled = !linhas.length;
  }
  $("nf-linhas").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-nf-ver]");
    if (!b) return;
    var e = NF.empresas.filter(function (x) { return x.cnpj === b.getAttribute("data-nf-ver"); })[0];
    if (!e) return;
    var comp = $("nf-comp").value, c = nfDadosComp(e);
    NFD = { linhas: [], tipo: "", emp: e, comp: comp };
    $("dlg-nfse-tit").textContent = e.codigo + " " + e.nome + " · " + nfComp(comp);
    $("nfd-resumo").textContent = (c.prestadas || 0) + " prestada(s), " + nfRs(c.valor_prestadas) + " · " + (c.tomadas || 0) + " tomada(s), " +
      nfRs(c.valor_tomadas) + (c.canceladas ? " · " + c.canceladas + " cancelada(s)" : "") +
      (nfIss(c) > 0 ? " · ISS a pagar fora do DAS: " + nfRs(c.iss_a_pagar) + " (⚠️ revisar com o Fiscal)" : "");
    $("nfd-pasta").textContent = "No Drive: 1CLIENTES › pasta do cliente " + e.codigo + " › FISCAL › XML › " + comp.slice(0, 4) + " › " + comp.slice(5) +
      " › NFS-e COMPETENCIA " + comp.slice(5) + "-" + comp.slice(0, 4) + " (ZIP com os XML + planilha completa).";
    $("nfd-msg").hidden = false;
    $("nfd-msg").textContent = "Carregando as notas…";
    $("nfd-linhas").textContent = "";
    $("dlg-nfse").showModal();
    api("/api/nfse/notas?comp=" + encodeURIComponent(comp) + "&cnpj=" + e.cnpj).then(function (r) {
      if (!r.notas) {
        $("nfd-msg").textContent = r.sem_tabela ? "A lista de notas ainda não está liberada no site (falta rodar o SQL 08). Use a planilha do Drive."
          : "A lista detalhada desta competência ainda não foi gerada. Ela aparece depois da próxima busca. Enquanto isso, use a planilha do Drive.";
        return;
      }
      NFD.linhas = r.notas;
      $("nfd-msg").hidden = true;
      renderNfd();
    }).catch(function (er) { $("nfd-msg").textContent = "Não consegui carregar: " + er.message; });
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-nfd-tipo]"), function (b) {
    b.addEventListener("click", function () { NFD.tipo = b.getAttribute("data-nfd-tipo"); renderNfd(); });
  });
  $("nfd-csv").addEventListener("click", function () {
    var e = NFD.emp, comp = NFD.comp;
    var linhas = [["Tipo", "Número", "Emissão", "CNPJ/CPF da outra parte", "Cliente / fornecedor", "Valor", "ISS", "Retenção", "Município", "Situação"]];
    NFD.linhas.filter(function (l) { return !NFD.tipo || l[0] === NFD.tipo; }).forEach(function (l) {
      linhas.push([l[0] === "P" ? "Prestada" : "Tomada", l[1], dataBr(l[2]), l[3], l[4], br(l[5]), br(l[6]), NFD_RET[l[7]] || "", l[8], NFD_SIT[l[9]] || l[9]]);
    });
    nfBaixar("NFS-e " + comp.slice(5) + "-" + comp.slice(0, 4) + " " + e.codigo + ".csv", linhas);
  });

  ["nf-resp", "nf-situacao", "nf-tipo"].forEach(function (id) { $(id).addEventListener("change", renderNfse); });
  $("nf-comp").addEventListener("change", renderNfse);
  $("nf-busca").addEventListener("input", renderNfse);
  Array.prototype.forEach.call(document.querySelectorAll("[data-nf-filtro]"), function (b) {
    b.addEventListener("click", function () {
      var f = b.getAttribute("data-nf-filtro");
      $("nf-situacao").value = $("nf-situacao").value === f ? "" : f;
      renderNfse();
    });
  });
  document.addEventListener("painel:aba", function (ev) { if (ev.detail === "nfse") carregarNfse(); });

  // ------------------------------------------------------------ aba SPED (Robô do SPED)
  var SPED = { itens: [], admin: false, pedidos: [] }, spTimer = null, SP_PESSOA_INICIAL = false;
  var SP_ROTULO = {
    recebido: "Recebido", erro_arquivo: "Erro no arquivo", validando: "Validando no programa da Receita",
    erro_validacao: "Erro na validação", pronto: "Validado – aguardando autorização",
    autorizado: "Autorizado – na fila para assinar", assinando: "Aguardando assinatura do certificado",
    transmitindo: "Transmitindo", transmitido: "Transmitido", recusado: "Recusado pela Receita", ignorado: "Ignorado"
  };
  var SP_GRUPO = {
    erro_arquivo: "atencao", erro_validacao: "atencao", recusado: "atencao", pronto: "pronto",
    recebido: "andamento", validando: "andamento", autorizado: "andamento", assinando: "andamento",
    transmitindo: "andamento", transmitido: "transmitido", ignorado: ""
  };
  var SP_TIPO = { ICMS: "EFD ICMS/IPI", CONTRIBUICOES: "EFD Contribuições" };
  function spComp(c) { return /^\d{4}-\d{2}$/.test(c || "") ? c.slice(5) + "/" + c.slice(0, 4) : (c || "–"); }

  function carregarSped() {
    clearTimeout(spTimer);
    return api("/api/sped").then(function (j) {
      SPED = { itens: j.itens || [], admin: !!j.admin, pedidos: j.pedidos || [] };
      preencherFiltrosSped();
      renderSped();
      if (ABA === "sped") spTimer = setTimeout(carregarSped, 30000);
    }).catch(function (e) { $("sp-frase").textContent = "Não consegui carregar: " + e.message; });
  }

  function preencherFiltrosSped() {
    var pessoas = {}, comps = {};
    SPED.itens.forEach(function (i) { if (i.enviado_por) pessoas[i.enviado_por] = 1; if (i.competencia) comps[i.competencia] = 1; });
    [["sp-pessoa", Object.keys(pessoas).sort(), function (x) { return x; }],
     ["sp-comp", Object.keys(comps).sort().reverse(), spComp]].forEach(function (cfg) {
      var sel = $(cfg[0]), atual = sel.value;
      while (sel.options.length > 1) sel.remove(1);
      cfg[1].forEach(function (v) { sel.appendChild(el("option", { value: v, texto: cfg[2](v) })); });
      sel.value = atual;
    });
    if (!SP_PESSOA_INICIAL && window.PAINEL_USUARIO) {   // abre nos arquivos de quem entrou
      SP_PESSOA_INICIAL = true;
      var eu = semAcento(primeiroNome(window.PAINEL_USUARIO));
      Array.prototype.forEach.call($("sp-pessoa").options, function (o) { if (o.value && semAcento(o.value) === eu) $("sp-pessoa").value = o.value; });
    }
  }

  function spFiltrados() {
    var sit = $("sp-situacao").value, pes = $("sp-pessoa").value, comp = $("sp-comp").value, tipo = $("sp-tipo").value;
    var busca = semAcento($("sp-busca").value.trim());
    return SPED.itens.filter(function (i) {
      if (i.situacao === "ignorado" && sit !== "") return false;
      if (sit && SP_GRUPO[i.situacao] !== sit) return false;
      if (pes && i.enviado_por !== pes) return false;
      if (comp && i.competencia !== comp) return false;
      if (tipo && i.tipo !== tipo) return false;
      if (busca && semAcento(i.codigo + " " + i.empresa).indexOf(busca) < 0) return false;
      return true;
    });
  }

  function renderSped() {
    var cont = { atencao: 0, pronto: 0, andamento: 0, transmitido: 0 };
    SPED.itens.forEach(function (i) { var g = SP_GRUPO[i.situacao]; if (g) cont[g]++; });
    Object.keys(cont).forEach(function (k) { $("sp-n-" + k).textContent = cont[k]; });
    var ult = SPED.pedidos[0];
    $("sp-frase").textContent = SPED.itens.length
      ? SPED.itens.length + " arquivo(s) no robô." + (ult ? " Último pedido: " + (ult.resposta || ult.status) + "." : "")
      : "Nenhum arquivo recebido ainda.";
    $("sp-autorizar").hidden = !SPED.admin;
    $("sp-todos").hidden = !SPED.admin;
    var lista = spFiltrados(), tb = $("sp-linhas");
    tb.textContent = "";
    lista.forEach(function (i) {
      var marca = el("td", { classe: "sp-sel" });
      if (SPED.admin && i.situacao === "pronto") {
        marca.appendChild(el("input", { type: "checkbox", "data-sp-id": i.id, "aria-label": "Autorizar " + i.codigo + " " + i.empresa }));
      }
      var sit = el("td", {}, [
        el("span", { classe: "sp-sit sp-" + (SP_GRUPO[i.situacao] || "outro"), texto: SP_ROTULO[i.situacao] || i.situacao })
      ]);
      if (i.motivo) sit.appendChild(el("div", { classe: "mini", texto: i.motivo }));
      if (i.recibo) sit.appendChild(el("div", { classe: "mini", texto: "Recibo: " + i.recibo }));
      tb.appendChild(el("tr", {}, [
        marca,
        el("td", {}, [el("strong", { texto: (i.codigo || "?") + " " }), document.createTextNode(i.empresa || i.arquivo || ""),
                      i.retificadora ? el("span", { classe: "mini", texto: " (retificadora)" }) : null]),
        el("td", { texto: SP_TIPO[i.tipo] || "–" }),
        el("td", { texto: spComp(i.competencia) }),
        sit,
        el("td", { texto: i.a_recolher || "" }),
        el("td", { texto: i.enviado_por || "" }),
        el("td", { texto: i.atualizado_em ? dataHoraBr(i.atualizado_em) : "" })
      ]));
    });
    $("sp-vazio").hidden = lista.length > 0;
    atualizarBotaoAutorizar();
  }

  function spMarcados() {
    return Array.prototype.map.call(document.querySelectorAll("#sp-linhas input[data-sp-id]:checked"), function (c) { return c.getAttribute("data-sp-id"); });
  }
  function atualizarBotaoAutorizar() {
    var n = spMarcados().length;
    $("sp-autorizar").disabled = n === 0;
    $("sp-autorizar").textContent = n ? "Autorizar transmissão (" + n + ")" : "Autorizar transmissão";
  }

  ["sp-situacao", "sp-pessoa", "sp-comp", "sp-tipo"].forEach(function (id) { $(id).addEventListener("change", renderSped); });
  $("sp-busca").addEventListener("input", renderSped);
  $("sp-linhas").addEventListener("change", atualizarBotaoAutorizar);
  $("sp-todos").addEventListener("change", function () {
    var v = this.checked;
    Array.prototype.forEach.call(document.querySelectorAll("#sp-linhas input[data-sp-id]"), function (c) { c.checked = v; });
    atualizarBotaoAutorizar();
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-sp-filtro]"), function (b) {
    b.addEventListener("click", function () { $("sp-situacao").value = b.getAttribute("data-sp-filtro"); renderSped(); });
  });
  $("sp-autorizar").addEventListener("click", function () {
    var ids = spMarcados();
    if (!ids.length) return;
    var nomes = SPED.itens.filter(function (i) { return ids.indexOf(i.id) >= 0; })
      .map(function (i) { return i.codigo + " " + (SP_TIPO[i.tipo] || "") + " " + spComp(i.competencia); });
    if (!confirm("Autorizar a transmissão à Receita de " + ids.length + " arquivo(s)?\n\n" + nomes.join("\n") +
                 "\n\nO robô vai abrir a assinatura no computador do escritório: escolha o certificado lá.")) return;
    api("/api/sped/autorizar", { ids: ids }).then(function (r) {
      toast(r.pendente ? "Autorização enviada. O computador do escritório recebe em até 5 minutos." : r.autorizados + " arquivo(s) autorizados.");
      return carregarSped();
    }).catch(function (e) { erroGeral(e.message); });
  });
  $("sp-processar").addEventListener("click", function () {
    api("/api/sped/processar", {}).then(function (r) {
      toast(r.pendente ? "Pedido enviado. O robô olha a pasta em até 5 minutos." : "O robô vai olhar a pasta agora.");
    }).catch(function (e) { erroGeral(e.message); });
  });
  document.addEventListener("painel:aba", function (ev) { if (ev.detail === "sped") carregarSped(); });

  // ------------------------------------------------------------ aba Robôs (só leitura)
  var RB = null, rbTimer = null;
  function carregarRobos() {
    clearTimeout(rbTimer);
    return api("/api/robos").then(function (j) {
      RB = j || {};
      renderRobos();
    }).catch(function (e) { erroGeral("Erro: " + e.message + "."); })
      .then(function () { if (ABA === "robos" || ABA === "mei") rbTimer = setTimeout(carregarRobos, 60000); });
  }
  function rbQuando(iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    var min = Math.round((Date.now() - d.getTime()) / 60000);
    if (min >= 0 && min < 1) return "agora há pouco";
    if (min >= 0 && min < 60) return "há " + min + " min";
    var hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    var hora = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
    if (d >= hoje && d < new Date(hoje.getTime() + 864e5)) return "hoje às " + hora;
    if (d >= new Date(hoje.getTime() - 864e5) && d < hoje) return "ontem às " + hora;
    return ("0" + d.getDate()).slice(-2) + "/" + ("0" + (d.getMonth() + 1)).slice(-2) + "/" + d.getFullYear() + " " + hora;
  }
  function rbComp(c) { return /^\d{4}-\d{2}$/.test(c || "") ? c.slice(5) + "/" + c.slice(0, 4) : (c || "—"); }
  function rbReais(v) { return "R$ " + Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function rbNum(v) { return v === undefined || v === null ? "—" : v; }
  var RB_SIT = {
    ligado: ["● Ligado", "rb-verde"], rodando: ["● Rodando agora", "rb-verde"], pausado: ["⏸ Pausado", "rb-amarelo"],
    desligado: ["○ Desligado", "rb-vermelho"], sob_pedido: ["Aguardando pedido", "rb-azul"], verificacao: ["Só conferência", "rb-azul"],
    sem_acesso: ["Sem acesso ao Drive", "rb-vermelho"], erro: ["Erro ao ler", "rb-vermelho"], desconhecido: ["Situação desconhecida", ""]
  };
  function rbCartao(titulo, r, numeros, extra, aba, nomeAba) {
    r = r || {};
    var sit = RB_SIT[r.situacao] || [r.situacao || "—", ""];
    var pend = r.pendencias || [];
    var dl = el("dl", { classe: "rb-numeros" }, numeros.map(function (n) {
      return el("div", null, [el("dt", { texto: n[0] }), el("dd", { texto: String(n[1]) })]);
    }));
    var lista = pend.length ? el("ul", { classe: "rb-pend" }, pend.map(function (t) { return el("li", { texto: t }); }))
      : el("ul", { classe: "rb-pend rb-nada" }, [el("li", { texto: "✔ Nada pendente" })]);
    var filhos = [
      el("div", { classe: "rb-cab" }, [el("h3", { texto: titulo }), el("span", { classe: "rb-sit " + sit[1], texto: sit[0] })]),
      el("p", { classe: "rb-ultima", texto: "Última atividade: " + rbQuando(r.ultima) }),
      dl, lista
    ].concat(extra || []);
    if (aba && $("tab-" + aba) && !$("tab-" + aba).hidden) {
      var b = el("button", { type: "button", classe: "btn btn-sec", texto: "Abrir " + nomeAba });
      b.addEventListener("click", function () { mostrarAba(aba); });
      filhos.push(b);
    }
    return el("article", { classe: "rb-cartao" }, filhos);
  }
  function rbDetalhes(titulo, itens) {
    if (!itens.length) return null;
    return el("details", { classe: "rb-lista" }, [el("summary", { texto: titulo }),
      el("ul", null, itens.map(function (f) { return el("li", null, f); }))]);
  }
  function renderRobos() {
    var R = (RB && RB.robos) || RB || {};
    var quando = (RB && RB.atualizado_em) || R.gerado_em || "";
    var min = quando ? (Date.now() - new Date(quando).getTime()) / 60000 : 1e9;
    var ok = min < 15;
    var c = $("rb-computador");
    c.textContent = "";
    c.appendChild(el("span", { classe: "rb-bola " + (ok ? "rb-verde" : "rb-vermelho"), "aria-hidden": "true" }));
    c.appendChild(document.createTextNode(ok
      ? " Computador do escritório ligado · resumo de " + rbQuando(quando)
      : " Sem notícias do computador do escritório" + (quando ? " desde " + rbQuando(quando) : "") + ". Ele pode estar desligado."));
    var box = $("rb-cartoes");
    box.textContent = "";
    if (!R.notas && !R.sped && !R.arquivista && !R.das_mei) {
      box.appendChild(el("p", { classe: "aviso-amarelo", texto: R.erro ? "Não consegui montar o resumo: " + R.erro
        : "O resumo dos robôs ainda não chegou. O computador do escritório manda em até 5 minutos." }));
      return;
    }

    var n = R.notas || {}, nf = n.nfse || {};
    box.appendChild(rbCartao("Robô de notas (NF-e / NFS-e)", n, [
      ["empresas com captura ligada", rbNum(n.empresas_ligadas)],
      ["com NFS-e de " + rbComp(n.competencia), rbNum(nf.com_notas)],
      ["sem procuração", rbNum(nf.sem_procuracao)]
    ], [el("p", { classe: "rb-ultima", texto: n.agenda_ligada ? "Captura semanal ligada · próxima: " + rbQuando(n.proxima) : "Captura semanal desligada" })],
    "robo", "Robô de notas"));

    var s = R.sped || {};
    box.appendChild(rbCartao("Robô do SPED", s, [
      ["aguardando autorização", rbNum(s.prontos)],
      ["transmitidos", rbNum(s.transmitidos)],
      ["com erro ou recusados", (s.erros || 0) + (s.recusados || 0)]
    ], null, "sped", "Robô do SPED"));

    var a = R.arquivista || {}, t = a.totais || {};
    var pcs = (a.computadores || []).map(function (p) {
      return [p.computador + (p.usuario ? " (" + p.usuario + ")" : ""), el("span", { texto: " · último uso " + rbQuando(p.ultimo) + " · " + p.semana + " na semana" })];
    });
    var ult = (a.ultimos || []).map(function (u) {
      return [(u.codigo ? u.codigo + " – " : "") + u.cliente, el("span", { texto: " · " + u.tipo + (u.competencia ? " " + u.competencia : "") + " · " + rbQuando(u.quando) + " · " + u.modo })];
    });
    box.appendChild(rbCartao("Robô Arquivista", a, [
      ["guardados hoje", rbNum(t.hoje)],
      ["nos últimos 7 dias", rbNum(t.semana)],
      ["perguntados (7 dias)", rbNum(t.perguntados)]
    ], [rbDetalhes("Computadores da equipe (" + pcs.length + ")", pcs), rbDetalhes("Últimos guardados", ult)]));

    var m = R.das_mei || {}, comp = rbComp(m.proxima_competencia);
    box.appendChild(rbCartao("Robô do DAS-MEI", m, [
      ["pagos de " + comp, rbNum(m.pagos_atual)],
      ["a pagar de " + comp, rbNum(m.abertos_atual)],
      ["MEIs com DAS atrasado", (m.atrasados || []).length],
      ["MEIs em dia", rbNum(m.em_dia)]
    ], [
      el("p", { classe: "rb-aviso", texto: "Aqui é só conferência: a situação é lida no PGMEI nos dias 10 e 23. As guias são emitidas pela equipe na conversa do Robô do DAS-MEI." })
    ], "mei", "Robô do DAS-MEI"));
    renderRelacaoMei(m);
  }
  // "01/2021 … 12/2021" vira "2021 (12 meses)"; ano incompleto lista os meses
  function rbCompsResumo(lista) {
    var anos = {};
    (lista || []).forEach(function (c) { var p = String(c).split("/"); (anos[p[1]] = anos[p[1]] || []).push(p[0]); });
    return Object.keys(anos).sort().map(function (a) {
      return anos[a].length === 12 ? a + " (ano todo)" : anos[a].join(", ") + "/" + a;
    }).join(" · ");
  }
  function renderRelacaoMei(m) {
    var tb = $("rb-mei-linhas"), comp = rbComp(m.proxima_competencia);
    $("rb-mei-th-sit").textContent = "Situação " + comp;
    $("rb-mei-th-guia").textContent = "A pagar de " + comp;
    tb.textContent = "";
    var lista = m.relacao || [];
    lista.forEach(function (r) {
      var sit = r.situacao_atual || "—", cls = /liquid/i.test(sit) ? "rb-ok" : (/devedor/i.test(sit) ? "rb-ruim" : "");
      var txt = /liquid/i.test(sit) ? "✔ Paga" : (/vencer/i.test(sit) ? "A vencer (dia 20)" : sit);
      tb.appendChild(el("tr", null, [
        el("td", { texto: r.codigo }),
        el("td", { texto: r.nome }),
        el("td", { classe: cls, texto: txt }),
        el("td", { classe: "num", texto: r.paga_atual ? "—" : (r.valor_atual ? rbReais(r.valor_atual) : "—") }),
        el("td", { classe: "num" + (r.meses ? " rb-ruim" : ""), texto: String(r.meses || 0) }),
        el("td", { texto: r.meses ? rbCompsResumo(r.competencias) : "em dia" }),
        el("td", { classe: "num", texto: r.total ? rbReais(r.total) : (r.meses ? "não lido" : "—") })
      ]));
    });
    $("rb-mei-vazio").hidden = lista.length > 0;
    var obs = [];
    if (m.fora_lista) obs.push(m.fora_lista + " MEI(s) tiveram guia mas não têm código Domínio: não estão nesta lista.");
    obs.push("Situação e valores lidos no PGMEI em " + (m.verificado_em ? m.verificado_em.split("-").reverse().join("/") : "—") +
             " (verificação automática dias 10 e 23; pagamentos feitos depois disso ainda não aparecem).");
    $("rb-mei-obs").textContent = obs.join(" ");
  }
  $("rb-atualizar").addEventListener("click", carregarRobos);
  document.addEventListener("painel:aba", function (ev) { if (ev.detail === "robos" || ev.detail === "mei") carregarRobos(); });

  // ------------------------------------------------------------ aba Emissão de notas (NFA-e SEFAZ-PI)
  var NFA = { itens: [], admin: false, pend: {} }, nfaTimer = null, NFA_ABERTA = null;
  var NFA_NATUREZAS = [   // [valor no site, texto] · a primeira é a escolhida ao abrir
    ["39", "Venda de Merc. Adquirida ou Rec. de Terceiros"], ["38", "Venda de Produção do Estabelecimento"],
    ["40", "Venda de Prod. do Estabelecimento, Fora do Estab."], ["41", "Remessa para Venda Fora do Estabelecimento"],
    ["18", "Op. com Bens do Ativo Imob. e Material de Uso ou Consumo"], ["19", "Outras Saídas de Mercadorias ou Prestações de Serviços"],
    ["45", "Venda de Gado com GTA"], ["12", "Remessa em bonificação, doação ou brinde"], ["10", "Devolução de compra para comercialização"]
  ];
  var NFA_FRETES = { SEM_FRETE: "Sem frete", POR_CONTA_REMETENTE: "Por conta de quem vende", POR_CONTA_DESTINATARIO: "Por conta de quem compra", POR_CONTA_TERCEIROS: "Por conta de terceiros" };
  var NFA_UNIDADES = ["UN", "UND", "KG", "G", "TON", "CX", "PCT", "FD", "DZ", "CENTO", "MIL", "L", "LT", "ML", "M", "M2", "M3",
                      "SC", "SC 50KG", "SC 60KG", "SACO 30kg", "CJ", "JG", "BALDE", "CARRADA", "LATA", "BAR", "CM"];
  var NFA_ROTULO = {
    pedido: "Na fila do robô", preparando: "Robô preenchendo o site", aguardando_ok: "Pronta – aguardando o ok do Hugo",
    autorizada: "Autorizada – o robô vai emitir", emitindo: "Emitindo (conferir no site se demorar)", emitida: "Emitida",
    aguardando_pagamento: "Gerou DAR – aguardando pagamento", erro: "Erro", descartada: "Descartada"
  };
  var NFA_GRUPO = {
    erro: "atencao", aguardando_ok: "pronto", pedido: "andamento", preparando: "andamento", autorizada: "andamento",
    emitindo: "andamento", aguardando_pagamento: "andamento", emitida: "feito", descartada: ""
  };
  var NFA_CLASSE = { atencao: "sp-atencao", pronto: "sp-pronto", andamento: "sp-andamento", feito: "sp-transmitido", "": "sp-outro" };

  function carregarNfa() {
    clearTimeout(nfaTimer);
    return api("/api/nfa").then(function (j) {
      NFA = { itens: j.itens || [], admin: !!j.admin, pend: j.pend || {}, erro: j.erro || "" };
      renderNfa();
      if (ABA === "nfa") nfaTimer = setTimeout(carregarNfa, 20000);
    }).catch(function (e) { $("nfa-frase").textContent = "Não consegui carregar: " + e.message; });
  }

  function nfaFiltrados() {
    var sit = $("nfa-situacao").value, busca = semAcento($("nfa-busca").value.trim());
    return NFA.itens.filter(function (i) {
      if (sit === "descartada") { if (i.situacao !== "descartada") return false; }
      else if (i.situacao === "descartada") return false;
      else if (sit && NFA_GRUPO[i.situacao] !== sit) return false;
      if (busca && semAcento(i.codigo + " " + i.empresa + " " + i.resumo).indexOf(busca) < 0) return false;
      return true;
    });
  }

  function renderNfa() {
    var cont = { atencao: 0, pronto: 0, andamento: 0, feito: 0 };
    NFA.itens.forEach(function (i) { var g = NFA_GRUPO[i.situacao]; if (g) cont[g]++; });
    Object.keys(cont).forEach(function (k) { $("nfa-n-" + k).textContent = cont[k]; });
    $("nfa-frase").textContent = NFA.erro ? NFA.erro
      : (cont.pronto ? cont.pronto + " nota(s) pronta(s) esperando o ok do Hugo. " : "") +
        (NFA.itens.length ? NFA.itens.length + " pedido(s) de nota." : "Nenhum pedido de nota ainda.");
    var lista = nfaFiltrados(), tb = $("nfa-linhas");
    tb.textContent = "";
    lista.forEach(function (i) {
      var g = NFA_GRUPO[i.situacao] || "";
      var sit = el("td", { "data-rotulo": "Situação" }, [el("span", { classe: "sp-sit " + NFA_CLASSE[g], texto: NFA_ROTULO[i.situacao] || i.situacao })]);
      if (i.motivo) sit.appendChild(el("span", { classe: "mini", texto: i.motivo }));
      if (NFA.pend && NFA.pend[i.id]) sit.appendChild(el("span", { classe: "mini", texto: NFA.pend[i.id] }));
      var nota = el("td", { "data-rotulo": "Nota" });
      if (i.numero) nota.appendChild(el("strong", { texto: "Nº " + i.numero }));
      if (i.chave) nota.appendChild(el("span", { classe: "mini", texto: "Chave " + i.chave }));
      if (i.total) nota.appendChild(el("span", { classe: "mini", texto: "Total R$ " + i.total }));
      if (i.arquivo) nota.appendChild(el("span", { classe: "mini", texto: i.arquivo }));
      var acoes = [];
      if (i.conferencia) acoes.push(el("button", { type: "button", classe: "btn btn-acao" + (i.situacao === "aguardando_ok" ? " principal" : ""), "data-nfa-ver": i.id,
        texto: i.situacao === "aguardando_ok" && NFA.admin ? "Conferir e emitir" : "Ver resumo" }));
      if (i.situacao === "erro" && !/CONFIRA NO SITE/.test(i.motivo || "")) acoes.push(el("button", { type: "button", classe: "btn btn-acao", "data-nfa-refazer": i.id, texto: "Tentar de novo" }));
      if (["pedido", "aguardando_ok", "erro"].indexOf(i.situacao) >= 0) acoes.push(el("button", { type: "button", classe: "btn btn-acao", "data-nfa-descartar": i.id, texto: "Descartar" }));
      tb.appendChild(el("tr", null, [
        el("td", { "data-rotulo": "Empresa" }, [el("strong", { texto: (i.codigo || "?") + " " }), document.createTextNode(i.empresa || "")]),
        el("td", { "data-rotulo": "Pedido", texto: i.resumo || "" }),
        sit,
        nota,
        el("td", { "data-rotulo": "Pedido por", texto: i.pedido_por || "" }),
        el("td", { "data-rotulo": "Atualizado", texto: i.atualizado_em ? dataHoraBr(i.atualizado_em) : "" }),
        el("td", null, [el("div", { classe: "nfa-acoes" }, acoes)])
      ]));
    });
    $("nfa-vazio").hidden = lista.length > 0;
  }

  function nfaPorId(id) { return NFA.itens.filter(function (i) { return i.id === id; })[0]; }

  $("nfa-linhas").addEventListener("click", function (ev) {
    var b = ev.target.closest("button");
    if (!b) return;
    var id = b.getAttribute("data-nfa-ver") || b.getAttribute("data-nfa-refazer") || b.getAttribute("data-nfa-descartar");
    var i = nfaPorId(id);
    if (!i) return;
    if (b.hasAttribute("data-nfa-ver")) return abrirConferencia(i);
    if (b.hasAttribute("data-nfa-refazer")) {
      return api("/api/nfa/refazer", { id: i.id }).then(function (r) {
        toast(r.pendente ? "Pedido enviado: o robô tenta de novo em até 5 minutos." : "O robô vai tentar de novo agora.");
        return carregarNfa();
      }).catch(function (e) { erroGeral(e.message); });
    }
    if (!confirm("Descartar o pedido de nota de " + i.codigo + " " + i.empresa + "?\n\n" + (i.resumo || ""))) return;
    api("/api/nfa/descartar", { id: i.id }).then(function (r) {
      toast(r.pendente ? "Pedido enviado: some da lista em até 5 minutos." : "Pedido descartado.");
      return carregarNfa();
    }).catch(function (e) { erroGeral(e.message); });
  });

  function abrirConferencia(i) {
    NFA_ABERTA = { id: i.id, hash: i.conf_hash };
    var ul = $("nfa-conf-linhas");
    ul.textContent = "";
    String(i.conferencia || "").split("\n").forEach(function (l) {
      if (l) ul.appendChild(el("li", { classe: /TOTAL DA NOTA/.test(l) ? "nfa-total" : "", texto: l }));
    });
    var pode = NFA.admin && i.situacao === "aguardando_ok" && i.conf_hash;
    $("nfa-emitir").hidden = !pode;
    $("nfa-conf-aviso").hidden = !pode;
    $("nfa-conf-sub").textContent = "Resumo da tela de Confirmação do site da SEFAZ · " + (i.codigo || "") + " " + (i.empresa || "") +
      (pode ? "" : " · " + (NFA_ROTULO[i.situacao] || i.situacao));
    $("dlg-nfa-conf").showModal();
  }

  $("nfa-emitir").addEventListener("click", function () {
    var i = NFA_ABERTA && nfaPorId(NFA_ABERTA.id);
    if (!i) return;
    if (!confirm("EMITIR a nota de " + i.codigo + " " + i.empresa + " no site da SEFAZ?\n\n" + (i.resumo || "") + "\nTotal R$ " + (i.total || "?") +
                 "\n\nDepois de emitida, só dá para cancelar pelo site da SEFAZ.")) return;
    var b = this;
    b.setAttribute("aria-disabled", "true");
    api("/api/nfa/emitir", { id: i.id, hash: NFA_ABERTA.hash }).then(function (r) {
      $("dlg-nfa-conf").close();
      toast(r.pendente ? "Ok enviado. O computador do escritório emite em até 5 minutos." : "Ok dado. O robô está emitindo.");
      return carregarNfa();
    }).catch(function (e) { erroGeral(e.message); })
      .then(function () { b.removeAttribute("aria-disabled"); });
  });

  // ---------- novo pedido
  function nfaEmpresas() {
    return (DADOS.empresas || []).filter(function (e) { return e.ativo !== false && digitos(e.cnpj).length === 14; });
  }
  function nfaAcharEmpresa(txt) {
    var t = semAcento(String(txt || "").trim()), cod = (t.match(/^(\d+)\b/) || [])[1];
    return nfaEmpresas().filter(function (e) {
      return (cod && String(e.codigo) === cod) || semAcento(e.codigo + " - " + e.nome) === t || semAcento(e.nome) === t;
    })[0];
  }
  function nfaLinhaItem() {
    var un = el("select", { "aria-label": "Unidade" });
    NFA_UNIDADES.forEach(function (u) { un.appendChild(el("option", { value: u, texto: u })); });
    var tr = el("tr", null, [
      el("td", null, [el("input", { type: "text", maxlength: "120", "aria-label": "Descrição", "data-c": "descricao" })]),
      el("td", null, [el("input", { type: "text", maxlength: "10", inputmode: "numeric", "aria-label": "NCM", "data-c": "ncm", placeholder: "00000000" })]),
      el("td", null, [un]),
      el("td", null, [el("input", { type: "text", inputmode: "decimal", "aria-label": "Quantidade", "data-c": "quantidade", placeholder: "1" })]),
      el("td", null, [el("input", { type: "text", inputmode: "decimal", "aria-label": "Valor unitário", "data-c": "valor_unitario", placeholder: "0,00" })]),
      el("td", { classe: "nfa-fecop" }, [el("input", { type: "checkbox", "aria-label": "Com FECOP", "data-c": "fecop" })]),
      el("td", null, [el("button", { type: "button", classe: "btn btn-acao", "data-nfa-tira": "1", texto: "Tirar" })])
    ]);
    un.setAttribute("data-c", "unidade");
    $("nfa-itens").appendChild(tr);
  }
  function nfaNumero(v) {
    v = String(v || "").trim();
    if (/,/.test(v)) v = v.replace(/\./g, "").replace(",", ".");
    var n = Number(v);
    return isFinite(n) ? n : NaN;
  }
  function nfaItens() {
    return Array.prototype.map.call($("nfa-itens").querySelectorAll("tr"), function (tr) {
      var it = {};
      Array.prototype.forEach.call(tr.querySelectorAll("[data-c]"), function (c) { it[c.getAttribute("data-c")] = c.type === "checkbox" ? c.checked : c.value.trim(); });
      return it;
    }).filter(function (it) { return it.descricao || it.ncm || it.quantidade || it.valor_unitario; });
  }
  function nfaTotal() {
    var t = 0;
    nfaItens().forEach(function (it) { var q = nfaNumero(it.quantidade), v = nfaNumero(it.valor_unitario); if (q > 0 && v > 0) t += q * v; });
    $("nfa-total").textContent = "Total: R$ " + moeda(t);
    return t;
  }
  function erroNfa(t) { $("erro-nfa").textContent = t; $("erro-nfa").hidden = !t; }

  $("nfa-nova").addEventListener("click", function () {
    $("form-nfa").reset();
    erroNfa("");
    var dl = $("nfa-lista-empresas");
    dl.textContent = "";
    nfaEmpresas().forEach(function (e) { dl.appendChild(el("option", { value: e.codigo + " - " + e.nome })); });
    var nat = $("nfa-natureza");
    nat.textContent = "";
    NFA_NATUREZAS.forEach(function (n) { nat.appendChild(el("option", { value: n[0], texto: n[1] })); });
    var fr = $("nfa-frete");
    fr.textContent = "";
    Object.keys(NFA_FRETES).forEach(function (k) { fr.appendChild(el("option", { value: k, texto: NFA_FRETES[k] })); });
    $("nfa-itens").textContent = "";
    nfaLinhaItem();
    nfaTotal();
    $("nfa-empresa-info").textContent = "";
    $("dlg-nfa").showModal();
  });
  $("nfa-empresa").addEventListener("change", function () {
    var e = nfaAcharEmpresa(this.value);
    $("nfa-empresa-info").textContent = e ? "CNPJ " + cnpjFmt(digitos(e.cnpj)) + (e.fiscal ? " · Fiscal: " + e.fiscal : "") : "Empresa não encontrada na lista (precisa ter CNPJ).";
  });
  $("nfa-mais").addEventListener("click", function () {
    if ($("nfa-itens").querySelectorAll("tr").length >= 10) return toast("No máximo 10 produtos por nota.");
    nfaLinhaItem();
  });
  $("nfa-itens").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-nfa-tira]");
    if (!b) return;
    if ($("nfa-itens").querySelectorAll("tr").length > 1) b.closest("tr").remove();
    nfaTotal();
  });
  $("nfa-itens").addEventListener("input", nfaTotal);

  $("form-nfa").addEventListener("submit", function (ev) {
    ev.preventDefault();
    erroNfa("");
    var emp = nfaAcharEmpresa($("nfa-empresa").value);
    if (!emp) return erroNfa("Escolha a empresa da lista (código - nome).");
    var doc = digitos($("nfa-d-doc").value);
    if (doc.length !== 11 && doc.length !== 14) return erroNfa("CPF (11 números) ou CNPJ (14 números) do destinatário.");
    if ($("nfa-d-nome").value.trim().length < 3) return erroNfa("Falta o nome do destinatário.");
    if (digitos($("nfa-d-cep").value).length !== 8) return erroNfa("CEP do destinatário com 8 números.");
    var itens = nfaItens();
    if (!itens.length) return erroNfa("Coloque pelo menos um produto.");
    for (var k = 0; k < itens.length; k++) {
      var it = itens[k], n = k + 1;
      if (it.descricao.length < 3) return erroNfa("Produto " + n + ": falta a descrição.");
      if (digitos(it.ncm).length !== 8) return erroNfa("Produto " + n + ": NCM com 8 números.");
      if (!(nfaNumero(it.quantidade) > 0)) return erroNfa("Produto " + n + ": quantidade inválida.");
      if (!(nfaNumero(it.valor_unitario) > 0)) return erroNfa("Produto " + n + ": valor unitário inválido.");
      it.quantidade = nfaNumero(it.quantidade);
      it.valor_unitario = nfaNumero(it.valor_unitario);
      it.ncm = digitos(it.ncm);
    }
    var nota = {
      remetente: { cnpj: digitos(emp.cnpj), ie: digitos($("nfa-ie").value) },
      destinatario: { doc: doc, nome: $("nfa-d-nome").value.trim().toUpperCase(), ie: digitos($("nfa-d-ie").value),
        cep: digitos($("nfa-d-cep").value), numero: $("nfa-d-num").value.trim() || "SN", complemento: $("nfa-d-comp").value.trim(),
        uf: ($("nfa-d-uf").value.trim() || "PI").toUpperCase(), cidade: $("nfa-d-cidade").value.trim(),
        logradouro: $("nfa-d-rua").value.trim(), bairro: $("nfa-d-bairro").value.trim() },
      natureza: $("nfa-natureza").value, frete: $("nfa-frete").value, info: $("nfa-info").value.trim(), itens: itens
    };
    var total = nfaTotal();
    var quem = doc.length === 11 ? nota.destinatario.nome.split(/\s+/)[0] : nota.destinatario.nome;
    var resumo = "Para " + quem + " · " + itens.length + " item(ns) · R$ " + moeda(total);
    var b = $("btn-nfa-salvar");
    b.setAttribute("aria-disabled", "true");
    api("/api/nfa/novo", { nota: nota, codigo: String(emp.codigo), empresa: emp.nome, resumo: resumo, total: moeda(total) }).then(function () {
      nota = null;
      $("dlg-nfa").close();
      toast("Pedido enviado. O robô prepara a nota e ela aparece aqui para o ok do Hugo.");
      return carregarNfa();
    }).catch(function (e) { erroNfa(e.message.charAt(0).toUpperCase() + e.message.slice(1) + "."); })
      .then(function () { b.removeAttribute("aria-disabled"); });
  });
  $("dlg-nfa").addEventListener("close", function () { $("nfa-d-doc").value = ""; $("nfa-d-nome").value = ""; });

  $("nfa-situacao").addEventListener("change", renderNfa);
  $("nfa-busca").addEventListener("input", renderNfa);
  Array.prototype.forEach.call(document.querySelectorAll("[data-nfa-filtro]"), function (b) {
    b.addEventListener("click", function () { $("nfa-situacao").value = b.getAttribute("data-nfa-filtro"); renderNfa(); });
  });
  document.addEventListener("painel:aba", function (ev) { if (ev.detail === "nfa") carregarNfa(); });

  // ------------------------------------------------------------ Robô contábil (extrato/cartão/notas → lançamentos da Domínio)
  // Lançamentos ficam salvos por empresa + conta + mês (contabil_extratos); as notas fiscais chegam sozinhas
  // das pastas FISCAL\XML do Drive (contabil_notas, enviadas pelo computador do escritório).
  // Arquivo gerado: leiaute 19 da Domínio "Lançamentos Contábeis em Lote (Leiaute Domínio Sistemas)",
  // posicional: 01 cabeçalho · 02 lote · 03 partida · 99 finalizador (posições conferidas no XML oficial da Domínio).
  var CT = { emp: null, regras: [], contas: [], plano: null, planoMapa: {}, planoProprio: false, linhas: [], exportacoes: [],
             notas: {}, notasExtra: [], aba: "visao", modo: "banco", mes: "", resumo: null, salvarTimer: null };
  var CB_BANCOS = [["001", "Banco do Brasil"], ["104", "Caixa"], ["237", "Bradesco"], ["341", "Itaú"], ["033", "Santander"],
    ["004", "Banco do Nordeste"], ["756", "Sicoob"], ["748", "Sicredi"], ["260", "Nubank"], ["077", "Inter"], ["336", "C6 Bank"],
    ["290", "PagBank"], ["323", "Mercado Pago"], ["380", "PicPay"], ["403", "Cora"], ["212", "Banco Original"], ["070", "BRB"],
    ["041", "Banrisul"], ["000", "Outro"]];

  function ctNorm(s) {
    return semAcento(s).toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/)
      .filter(function (p) { return p && !/\d/.test(p); }).join(" ");
  }
  function ctMoeda(v) { return Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function ctDataBr(iso) { return iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : ""; }
  function ctMsg(t) { var e = $("cb-msg"); e.textContent = t || ""; e.hidden = !t; }
  function ctInt(v) { var s = String(v == null ? "" : v).trim(); return /^\d{1,7}$/.test(s) ? parseInt(s, 10) : 0; }
  function ctTipo(l) { return l.valor >= 0 ? "E" : "S"; }
  function ctDias(a, b) { return (Date.parse(a) - Date.parse(b)) / 86400000; }
  function ctMesBr(m) { return m ? m.slice(5, 7) + "/" + m.slice(0, 4) : ""; }
  function ctMesSoma(m, n) { var a = +m.slice(0, 4), b = +m.slice(5, 7) - 1 + n; a += Math.floor(b / 12); b = ((b % 12) + 12) % 12; return a + "-" + ("0" + (b + 1)).slice(-2); }
  function ctMesAtual() { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2); }
  function ctBancoNome(cod) { var b = CB_BANCOS.filter(function (x) { return x[0] === cod; })[0]; return b ? b[1] : (cod || ""); }
  function ctNumConta(c) { return c.numero || (c.final ? "•••• " + c.final : ""); }
  function ctContaTitulo(c) {
    var bn = c.banco && c.banco !== "000" ? ctBancoNome(c.banco) : "";
    if (bn && ctNorm(c.apelido).indexOf(ctNorm(bn)) === 0) bn = "";
    return (c.tipo === "cartao" ? "Cartão " : "") + (bn ? bn + " · " : "") + c.apelido +
      (c.agencia || ctNumConta(c) ? " · " + [c.agencia, ctNumConta(c)].filter(Boolean).join("/") : "");
  }
  function ctMascarar(h) { return String(h || "").replace(/(^|[^\d])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?!\d)/g, "$1***"); }

  // ---- empresas e início (todas as empresas com movimento)
  function ctEmpresas() {
    return (DADOS.empresas || []).filter(function (e) { return e.codigo; })
      .sort(function (a, b) { return (parseInt(a.codigo, 10) || 0) - (parseInt(b.codigo, 10) || 0); });
  }
  function ctPreencherEmpresas() {
    var dl = $("cb-empresas");
    if (!dl.childNodes.length) ctEmpresas().forEach(function (e) { dl.appendChild(el("option", { value: e.codigo + " - " + (e.nome || "") })); });
  }
  function ctCarregarResumo() {
    return api("/api/contabil/resumo").then(function (r) { CT.resumo = r; ctRenderInicio(); },
      function (e) { ctMsg("Não deu para carregar o resumo das empresas: " + e.message); });
  }
  function ctResumoEmpresa(cod) {
    var r = CT.resumo || { extratos: [], notas: [] }, meses = {}, contas = {}, pend = 0, nn = 0;
    r.extratos.forEach(function (x) {
      if (String(x.codigo) !== String(cod)) return;
      var m = meses[x.mes] = meses[x.mes] || { n: 0, regra: 0, falta: 0, notas: 0 };
      m.n += x.total || 0; m.regra += x.regra || 0; m.falta += x.falta || 0; pend += x.falta || 0; contas[x.conta_id] = 1;
    });
    r.notas.forEach(function (x) {
      if (String(x.codigo) !== String(cod)) return;
      var m = meses[x.mes] = meses[x.mes] || { n: 0, regra: 0, falta: 0, notas: 0 };
      m.notas += x.qtd || 0; nn += x.qtd || 0;
    });
    return { meses: meses, pend: pend, notas: nn, comExtrato: Object.keys(contas).length > 0 };
  }
  function ctBarras(meses, alvo) {
    var lista = Object.keys(meses).sort().slice(-6), max = 1;
    lista.forEach(function (m) { max = Math.max(max, meses[m].n || meses[m].notas || 0); });
    var box = el("div", { classe: "cb-barras", role: "img", "aria-label": "Movimento por mês" });
    lista.forEach(function (m) {
      var x = meses[m], usa = x.n || x.notas || 0, pct = x.n ? Math.round((x.n - x.falta) * 100 / x.n) : 0;
      var tit = x.n ? x.n + " lançamentos em " + ctMesBr(m) + ", " + pct + "% com conta" + (x.notas ? " · " + x.notas + " notas" : "")
                    : (x.notas || 0) + " notas em " + ctMesBr(m) + " (sem extrato)";
      box.appendChild(el("div", { classe: "cb-barra" + (x.n ? "" : " cb-barra-so-notas"), title: tit }, [
        el("span", { classe: "cb-barra-n", texto: String(usa) }),
        el("span", { classe: "cb-barra-col" }, [ctAltura(el("span", { classe: "cb-barra-total" }, [ctAltura(el("span", { classe: "cb-barra-regra" }), x.n ? pct : 0)]),
          Math.max(6, Math.round(usa * 100 / max)))]),
        el("span", { classe: "cb-barra-mes", texto: ctMesBr(m) }),
        el("span", { classe: "cb-barra-pct", texto: x.n ? pct + "%" : "notas" })
      ]));
    });
    alvo.appendChild(box);
  }
  function ctRenderInicio() {
    var grade = $("cb-grade"), filtro = $("cb-ini-mostrar").value, b = ctNorm($("cb-ini-busca").value), bd = digitos($("cb-ini-busca").value);
    grade.textContent = "";
    var n = 0, com = 0;
    ctEmpresas().forEach(function (e) {
      var r = ctResumoEmpresa(e.codigo), tem = Object.keys(r.meses).length > 0;
      if (tem) com++;
      if (filtro !== "todas" && !tem) return;
      if (filtro === "pend" && !r.pend) return;
      if (filtro === "notas" && r.comExtrato) return;
      if (b && ctNorm(e.nome).indexOf(b) < 0 && !(bd && (String(e.codigo) === bd || digitos(e.cnpj).indexOf(bd) >= 0))) return;
      if (!b && bd && String(e.codigo) !== bd && digitos(e.cnpj).indexOf(bd) < 0) return;
      if (++n > 240) return;
      var card = el("button", { type: "button", classe: "cb-card", "data-cbemp": String(e.codigo) });
      card.appendChild(el("span", { classe: "cb-card-nome", texto: e.codigo + " · " + (e.nome || "") }));
      card.appendChild(el("span", { classe: "cb-card-cnpj", texto: e.cnpj || "" }));
      card.appendChild(el("span", { classe: "cb-card-info" }, [
        el("strong", { texto: String(Object.keys(r.meses).length) }), " meses com movimento",
        r.notas ? " · " + r.notas + " notas" : "", r.pend ? el("span", { classe: "cb-card-pend", texto: " · " + r.pend + " sem conta" }) : null]));
      if (tem) ctBarras(r.meses, card); else card.appendChild(el("span", { classe: "mini", texto: "Sem movimento ainda" }));
      card.appendChild(el("span", { classe: "cb-card-abrir", texto: "Abrir →" }));
      grade.appendChild(card);
    });
    $("cb-ini-vazio").hidden = !!n;
    $("cb-ini-info").textContent = com + " empresas com movimento" + (n > 240 ? " · mostrando 240: use a busca" : "");
  }
  function ctMostrarInicio() {
    CT.emp = null; CT.linhas = [];
    $("cb-inicio").hidden = false; $("cb-empresa-area").hidden = true; $("cb-empresa").value = "";
    ctMsg("");
    ctCarregarResumo();
  }
  function ctAcharEmpresa(txt) {
    var t = String(txt || "").trim(), m = t.match(/^(\d+)/), lista = ctEmpresas();
    if (m) return lista.filter(function (e) { return String(e.codigo) === m[1]; })[0] || null;
    var n = ctNorm(t), achou = n ? lista.filter(function (e) { return ctNorm(e.nome).indexOf(n) >= 0; }) : [];
    return achou.length === 1 ? achou[0] : null;
  }
  function ctAbrirEmpresa(e, aba) {
    ctMsg("");
    $("cb-empresa").value = e.codigo + " - " + (e.nome || "");
    return api("/api/contabil?codigo=" + encodeURIComponent(e.codigo)).then(function (r) {
      CT.emp = e; CT.linhas = []; CT.notas = {}; CT.notasExtra = [];
      CT.regras = r.regras || []; CT.contas = r.contas || []; CT.exportacoes = r.exportacoes || [];
      ctUsarPlano(r.plano || r.plano_padrao, r.plano ? r.plano_em : r.plano_padrao_em, !!r.plano);
      $("cb-inicio").hidden = true; $("cb-empresa-area").hidden = false;
      $("cb-emp-nome").textContent = e.codigo + " · " + (e.nome || ""); $("cb-emp-cnpj").textContent = e.cnpj ? " · CNPJ " + e.cnpj : "";
      var ult = (CT.resumo ? CT.resumo.extratos : []).filter(function (x) { return String(x.codigo) === String(e.codigo); })
        .map(function (x) { return x.mes; }).sort().pop();
      CT.mes = ult || ctMesSoma(ctMesAtual(), -1);
      $("cb-mes").value = CT.mes; $("cb-notas-mes").value = CT.mes;
      ctRenderContasTabela(); ctRenderRegras(); ctPreencherContasRegra();
      ctMostrarSub(aba || (CT.contas.length ? "visao" : "contas"));
      if (!CT.contas.length) ctMsg("Esta empresa ainda não tem conta cadastrada: cadastre a conta do banco (ou cartão) e o código reduzido na Domínio.");
      ctCarregarNotas(ctMesSoma(ctMesAtual(), -13), ctMesAtual()).then(function () { if (CT.aba === "visao") ctRenderVisao(); });
    }).catch(function (err) { ctMsg("Não deu para abrir a empresa: " + err.message); });
  }
  function ctEscolherEmpresa() {
    var e = ctAcharEmpresa($("cb-empresa").value);
    if (!e) { if ($("cb-empresa").value.trim()) ctMsg("Não achei essa empresa. Digite o código Domínio ou escolha na lista."); return; }
    if (CT.emp && CT.emp.codigo === e.codigo) return;
    ctAbrirEmpresa(e);
  }

  // ---- sub-abas
  function ctMostrarSub(qual) {
    if (qual === "cartao") { CT.modo = "cartao"; qual = "extrato"; }
    else if (qual === "extrato") CT.modo = "banco";
    var marcado = qual === "extrato" ? (CT.modo === "cartao" ? "cartao" : "extrato") : qual;
    CT.aba = qual;
    Array.prototype.forEach.call(document.querySelectorAll("#cb-subabas .cb-sub"), function (b) { b.setAttribute("aria-pressed", b.dataset.cbaba === marcado ? "true" : "false"); });
    Array.prototype.forEach.call(document.querySelectorAll("#aba-cont .cb-painel"), function (p) { p.hidden = !CT.emp || p.dataset.cbpainel !== qual; });
    if (qual === "extrato") ctPrepararExtrato();
    if (qual === "visao") ctRenderVisao();
    if (qual === "plano") ctRenderPlano();
    if (qual === "notas") { $("cb-notas-mes").value = CT.mes; ctCarregarNotas(ctMesSoma(CT.mes, -1), CT.mes).then(ctRenderNotas); }
  }
  function ctPrepararExtrato() {
    var cartao = CT.modo === "cartao";
    $("cb-p1-tit").textContent = cartao ? "Cartão de crédito" : "Extrato bancário";
    $("cb-conta-rot").textContent = cartao ? "Cartão" : "Conta";
    $("cb-escolher-txt").textContent = cartao ? "Importar fatura" : "Importar extrato";
    ctRenderContas();
    ctCarregarMes();
  }

  // ---- contas (agência bancária)
  function ctRenderContas(selId) {
    var s = $("cb-conta"), atual = selId || s.value;
    var lista = CT.contas.filter(function (c) { return (c.tipo || "banco") === CT.modo; });
    s.textContent = "";
    if (!lista.length) s.appendChild(el("option", { value: "", texto: CT.modo === "cartao" ? "Nenhum cartão cadastrado" : "Nenhuma conta cadastrada" }));
    lista.forEach(function (c) {
      var o = el("option", { value: c.id, texto: ctContaTitulo(c) + " · conta " + c.conta });
      if (c.id === atual) o.selected = true;
      s.appendChild(o);
    });
    s.disabled = !lista.length;
  }
  function ctContaBanco() { var id = $("cb-conta").value; return CT.contas.filter(function (c) { return c.id === id; })[0] || null; }
  function ctSalvarConta(c) {
    return api("/api/contabil/conta", { conta: c }).then(function (r) {
      var nova = r.conta || c;
      CT.contas = CT.contas.filter(function (x) { return x.id !== nova.id; }).concat([nova])
        .sort(function (a, b) { return a.apelido.localeCompare(b.apelido); });
      ctRenderContas(nova.id); ctRenderContasTabela(); ctPreencherContasRegra();
      return nova;
    });
  }
  var CB_EDIT_CONTA = null;
  function ctRenderContasTabela() {
    var tb = $("cb-contas");
    tb.textContent = "";
    CT.contas.forEach(function (c) {
      var tr = el("tr");
      tr.appendChild(el("td", { texto: c.tipo === "cartao" ? "Cartão de crédito" : "Conta bancária" }));
      tr.appendChild(el("td", { texto: c.banco ? ctBancoNome(c.banco) : "" }));
      tr.appendChild(el("td", { texto: c.agencia || "" }));
      tr.appendChild(el("td", { texto: ctNumConta(c) }));
      tr.appendChild(el("td", { texto: c.apelido }));
      tr.appendChild(el("td", {}, [String(c.conta), CT.planoMapa[c.conta] ? el("span", { classe: "cb-nome", texto: CT.planoMapa[c.conta][2] }) : null]));
      tr.appendChild(el("td", { classe: "cb-acoes" }, [
        el("button", { type: "button", classe: "btn btn-acao", "data-conta": c.id, "data-acao": "editar", texto: "Editar" }),
        el("button", { type: "button", classe: "btn btn-acao", "data-conta": c.id, "data-acao": "excluir", texto: "Remover" })
      ]));
      tb.appendChild(tr);
    });
    $("cb-contas-vazio").hidden = !!CT.contas.length;
  }
  function ctLimparFormConta() {
    CB_EDIT_CONTA = null;
    ["cb-fc-apelido", "cb-fc-agencia", "cb-fc-numero", "cb-fc-conta"].forEach(function (id) { $(id).value = ""; });
    $("cb-fc-tipo").value = "banco"; $("cb-fc-banco").value = "001";
    $("cb-fc-salvar").textContent = "Adicionar"; $("cb-fc-cancelar").hidden = true;
  }
  function ctPreencherContasRegra() {
    [["cb-nr-cb", [["", "Todas as contas"]]], ["cb-regras-cb", [["*", "Todas"], ["", "Só as gerais"]]]].forEach(function (p) {
      var s = $(p[0]), v = s.value;
      s.textContent = "";
      p[1].concat(CT.contas.map(function (c) { return [c.id, ctContaTitulo(c)]; })).forEach(function (o) { s.appendChild(el("option", { value: o[0], texto: o[1] })); });
      s.value = v; if (s.selectedIndex < 0) s.selectedIndex = 0;
    });
  }

  // ---- plano de contas (padrão do escritório ou próprio da empresa)
  function ctUsarPlano(contas, em, proprio) {
    CT.plano = contas && contas.length ? contas : null;
    CT.planoProprio = !!(proprio && CT.plano);
    CT.planoMapa = {};
    var dl = $("cb-plano-lista");
    dl.textContent = "";
    (CT.plano || []).forEach(function (c) {
      CT.planoMapa[c[0]] = c;
      dl.appendChild(el("option", { value: String(c[0]), label: (c[1] ? c[1] + " " : "") + c[2] }));
    });
    $("cb-plano-info").textContent = CT.plano ? "· " + (CT.planoProprio ? "plano próprio da empresa" : "plano padrão do escritório") + " · " + CT.plano.length + " contas" +
      (em ? " · carregado em " + ctDataBr(String(em).slice(0, 10)) : "") : "· não carregado";
  }
  function ctLerPlano(texto) {
    var contas = [], vistos = {};
    texto.split(/\r?\n/).forEach(function (linha) {
      var partes = linha.split(/[;\t|]|,(?=\S)|\s{2,}/).map(function (p) { return p.replace(/^"|"$/g, "").trim(); }).filter(Boolean);
      var red = null, cls = "", nome = "";
      partes.forEach(function (p) {
        if (red === null && /^\d{1,7}$/.test(p)) red = parseInt(p, 10);
        else if (!cls && /^\d+(\.\d+)+$/.test(p)) cls = p;
        else if (/[A-Za-zÀ-ú]/.test(p) && p.length > nome.length) nome = p;
      });
      if (red && nome && !vistos[red]) { vistos[red] = 1; contas.push([red, cls, nome.slice(0, 120)]); }
    });
    return contas;
  }
  function ctRenderPlano() {
    var tb = $("cb-plano"), b = ctNorm($("cb-plano-busca").value), bn = $("cb-plano-busca").value.replace(/[^\d.]/g, "");
    var usadas = {};
    CT.regras.forEach(function (r) { usadas[r.conta] = (usadas[r.conta] || 0) + 1; });
    tb.textContent = "";
    var n = 0;
    (CT.plano || []).forEach(function (c) {
      if (b && ctNorm(c[2]).indexOf(b) < 0) return;
      if (!b && bn && String(c[0]) !== bn && c[1].indexOf(bn) !== 0) return;
      if (++n > 400) return;
      var tr = el("tr");
      tr.appendChild(el("td", { texto: String(c[0]) }));
      tr.appendChild(el("td", { texto: c[1] }));
      tr.appendChild(el("td", { texto: c[2] }));
      tr.appendChild(el("td", { texto: usadas[c[0]] ? usadas[c[0]] + (usadas[c[0]] === 1 ? " regra" : " regras") : "" }));
      tb.appendChild(tr);
    });
    $("cb-plano-vazio").hidden = !!CT.plano;
    if (n > 400) tb.appendChild(el("tr", {}, [el("td", { colspan: "4", classe: "mini", texto: "Mostrando 400 de " + n + ". Use a busca para achar a conta." })]));
  }
  function ctCarregarPlano(inp, codigo) {
    var f = inp.files[0];
    if (!f) return;
    f.arrayBuffer().then(function (buf) {
      var contas = ctLerPlano(ctDecodificar(buf));
      if (contas.length < 5) throw new Error("não achei as contas no arquivo (preciso do código reduzido e do nome em cada linha)");
      var para = codigo === "PADRAO" ? "o PLANO PADRÃO do escritório (vale para todas as empresas sem plano próprio)" : "o plano próprio da empresa " + codigo;
      if (!confirm("Achei " + contas.length + " contas no arquivo.\nExemplo: " + contas.slice(0, 3).map(function (c) { return c[0] + " " + c[1] + " " + c[2]; }).join(" · ") +
        "\n\nSalvar como " + para + "?")) return;
      return api("/api/contabil/plano", { codigo: codigo, contas: contas }).then(function () {
        if (codigo !== "PADRAO" || !CT.planoProprio) ctUsarPlano(contas, new Date().toISOString(), codigo !== "PADRAO");
        ctRenderContasTabela(); ctRenderRegras(); ctRenderPlano(); if (CT.linhas.length) ctRenderLinhas();
        toast("Plano de contas salvo (" + contas.length + " contas).");
      });
    }).catch(function (e) { ctMsg("Plano de contas: " + e.message); }).then(function () { inp.value = ""; });
  }

  // ---- leitura dos arquivos (extrato e fatura)
  function ctDecodificar(buf) {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); }
    catch (e) { return new TextDecoder("windows-1252").decode(buf); }
  }
  function ctValor(s) {
    var t = String(s || "").replace(/R\$|\s/g, ""), neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (/[Dd]$/.test(t)) { neg = true; t = t.slice(0, -1); } else if (/[Cc]$/.test(t)) t = t.slice(0, -1);
    if (/-$/.test(t)) { neg = true; t = t.slice(0, -1); }
    if (/^-/.test(t)) { neg = !neg; t = t.slice(1); }
    if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(/,/g, "");
    var v = parseFloat(t);
    return isNaN(v) ? null : (neg ? -v : v);
  }
  function ctData(s) {
    var t = String(s || "").trim(), m;
    if ((m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/))) return m[3] + "-" + m[2] + "-" + m[1];
    if ((m = t.match(/^(\d{2})\/(\d{2})\/(\d{2})$/))) return "20" + m[3] + "-" + m[2] + "-" + m[1];
    if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})/))) return m[1] + "-" + m[2] + "-" + m[3];
    if ((m = t.match(/^(\d{4})(\d{2})(\d{2})/))) return m[1] + "-" + m[2] + "-" + m[3];
    return "";
  }
  var CT_SALDO = /^SALDO\b|\bSALDO (ANTERIOR|DO DIA|FINAL|DISPONIVEL|ATUAL)\b|^S A L D O/;
  function ctHash(txt) {
    if (!window.crypto || !crypto.subtle) return Promise.resolve("");
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode("staff-contabil|" + txt)).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("").slice(0, 32);
    });
  }
  function ctLerOfx(txt) {
    var campo = function (bloco, nome) { var m = bloco.match(new RegExp("<" + nome + ">([^<\\r\\n]*)", "i")); return m ? m[1].trim() : ""; };
    var conta = (txt.match(/<BANKACCTFROM>[\s\S]*?(<\/BANKACCTFROM>|<\/STMTRS>)/i) || txt.match(/<CCACCTFROM>[\s\S]*?(<\/CCACCTFROM>|<\/CCSTMTRS>)/i) || [""])[0];
    var info = { banco: campo(conta, "BANKID"), agencia: campo(conta, "BRANCHID"), numero: campo(conta, "ACCTID") };
    var identTxt = (info.banco + "|" + info.agencia + "|" + info.numero).replace(/\s/g, "");
    var linhas = [];
    (txt.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) || []).forEach(function (b) {
      var v = parseFloat(campo(b, "TRNAMT").replace(",", "."));
      var data = ctData(campo(b, "DTPOSTED"));
      var memo = campo(b, "MEMO"), nome = campo(b, "NAME");
      var hist = memo || nome;
      if (memo && nome && ctNorm(memo).indexOf(ctNorm(nome)) < 0) hist = memo + " " + nome;
      if (!data || !v || isNaN(v)) return;
      linhas.push({ data: data, hist: hist.replace(/\s+/g, " ").trim(), valor: Math.round(v * 100) / 100, fitid: campo(b, "FITID") });
    });
    return { linhas: linhas, identTxt: identTxt.replace(/\|/g, "") ? identTxt : "", info: info };
  }
  function ctDividir(linha, sep) {
    var r = [], cur = "", q = false;
    for (var i = 0; i < linha.length; i++) {
      var ch = linha[i];
      if (ch === '"') { if (q && linha[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (ch === sep && !q) { r.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    r.push(cur.trim());
    return r;
  }
  function ctLerCsv(txt) {
    var ls = txt.replace(/^﻿/, "").split(/\r?\n/).filter(function (l) { return l.trim(); });
    var amostra = ls.slice(0, 15).join("\n");
    var sep = [";", "\t", ","].sort(function (a, b) { return amostra.split(b).length - amostra.split(a).length; })[0];
    var rows = ls.map(function (l) { return ctDividir(l, sep); });
    var cab = -1, c = {};
    for (var i = 0; i < Math.min(rows.length, 30) && cab < 0; i++) {
      var r = rows[i].map(function (x) { return semAcento(x); });
      var di = r.findIndex(function (x) { return /^(data|date|dt)\b/.test(x); });
      if (di >= 0) {
        cab = i; c.data = di;
        c.hist = r.findIndex(function (x) { return /hist|descri|memo|lancamento|detalhe|complemento|estabelecimento/.test(x); });
        c.valor = r.findIndex(function (x) { return /^(valor|value|montante|quantia)/.test(x); });
        c.cred = r.findIndex(function (x) { return /credito|entrada/.test(x); });
        c.deb = r.findIndex(function (x) { return /debito|saida/.test(x); });
        c.dc = r.findIndex(function (x) { return /^(d\/c|c\/d|tipo|natureza|sinal)$/.test(x); });
      }
    }
    var linhas = [];
    rows.slice(cab + 1).forEach(function (r) {
      var data, hist, v = null;
      if (cab >= 0) {
        data = ctData(r[c.data]);
        hist = c.hist >= 0 ? r[c.hist] : r.filter(function (x, k) { return k !== c.data && !/^[\d.,\-R$ ()DCdc]+$/.test(x); }).join(" ");
        if (c.valor >= 0) {
          v = ctValor(r[c.valor]);
          if (v !== null && c.dc >= 0 && /^d/i.test(r[c.dc] || "")) v = -Math.abs(v);
          if (v !== null && c.dc >= 0 && /^c/i.test(r[c.dc] || "")) v = Math.abs(v);
        } else {
          var cr = c.cred >= 0 ? ctValor(r[c.cred]) : null, db = c.deb >= 0 ? ctValor(r[c.deb]) : null;
          if (cr) v = Math.abs(cr); else if (db) v = -Math.abs(db);
        }
      } else {
        data = ctData(r[0]);
        var nums = r.map(ctValor);
        for (var k = r.length - 1; k > 0 && v === null; k--) if (/\d/.test(r[k]) && nums[k] !== null && !ctData(r[k])) v = nums[k];
        hist = r.slice(1).filter(function (x) { return /[A-Za-z]/.test(x); }).join(" ");
      }
      if (!data || !v) return;
      linhas.push({ data: data, hist: String(hist || "").replace(/\s+/g, " ").trim(), valor: Math.round(v * 100) / 100, fitid: "" });
    });
    return { linhas: linhas, identTxt: "", info: null };
  }
  function ctContaDoOfx(info, h) {
    if (!info) return null;
    var ag = digitos(info.agencia).replace(/^0+/, ""), nu = digitos(info.numero).replace(/^0+/, "");
    return CT.contas.filter(function (c) {
      if (h && c.ident === h) return true;
      var cn = digitos(c.numero).replace(/^0+/, "");
      return cn && nu && (nu === cn || nu.indexOf(cn) === 0 || cn.indexOf(nu) === 0) && (!c.agencia || !ag || digitos(c.agencia).replace(/^0+/, "") === ag);
    })[0] || null;
  }

  // ---- lançamentos salvos (por empresa + conta + mês)
  function ctDeSalvo(x, i) {
    return { i: i, data: x.d, hist: x.h, valor: x.v, fitid: x.f || "", conta: x.c ? String(x.c) : "", historico: x.hi ? String(x.hi) : "",
             comp: x.co || "", origem: x.o === "manual" ? "manual" : "", regra: null, nota: null, lembrar: false, sel: false };
  }
  function ctParaSalvar(l) {
    var x = { d: l.data, h: ctMascarar(l.hist), v: l.valor };
    if (l.fitid) x.f = l.fitid;
    if (ctInt(l.conta)) x.c = ctInt(l.conta);
    if (ctInt(l.historico)) x.hi = ctInt(l.historico);
    if (l.comp) x.co = l.comp;
    if (l.origem) x.o = l.origem;
    return x;
  }
  function ctChave(l) { return (l.fitid ? l.fitid + "|" : "") + l.data + "|" + Number(l.valor).toFixed(2) + "|" + (l.fitid ? "" : ctNorm(l.hist)); }
  function ctCarregarMes() {
    var banco = ctContaBanco();
    CT.linhas = [];
    $("cb-mes-txt").textContent = ctMesBr(CT.mes);
    if (!banco || !CT.mes) { $("cb-sec-lanc").hidden = true; $("cb-sem-lanc").hidden = !banco; return Promise.resolve(); }
    var emp = CT.emp;
    return Promise.all([
      api("/api/contabil/extrato?codigo=" + encodeURIComponent(emp.codigo) + "&conta=" + encodeURIComponent(banco.id) + "&mes=" + CT.mes),
      ctCarregarNotas(ctMesSoma(CT.mes, -4), ctMesSoma(CT.mes, 1))
    ]).then(function (r) {
      if (CT.emp !== emp || ctContaBanco() !== banco) return;
      CT.linhas = (r[0].linhas || []).map(ctDeSalvo);
      CT.salvoEm = r[0].atualizado_em || "";
      ctAplicarRegras();
      $("cb-sec-lanc").hidden = !CT.linhas.length; $("cb-sem-lanc").hidden = !!CT.linhas.length;
      $("cb-salvo").textContent = CT.salvoEm ? "· salvo em " + ctDataBr(CT.salvoEm.slice(0, 10)) : "";
      if (CT.linhas.length) ctRenderLinhas();
    }).catch(function (e) { ctMsg("Não carregou os lançamentos: " + e.message); });
  }
  function ctContagemLinhas(ls) {
    var c = { total: ls.length, regra: 0, falta: 0 };
    ls.forEach(function (l) { if (l.origem === "regra") c.regra++; if (ctProblema(l)) c.falta++; });
    return c;
  }
  function ctSalvarMes(mes, linhas, banco) {
    var c = ctContagemLinhas(linhas);
    var x = { codigo: CT.emp.codigo, conta_id: banco.id, mes: mes, linhas: linhas.map(ctParaSalvar), total: c.total, regra: c.regra, falta: c.falta };
    return api("/api/contabil/extrato", { extrato: x }).then(function () {
      if (CT.resumo) {
        CT.resumo.extratos = CT.resumo.extratos.filter(function (y) { return !(String(y.codigo) === String(x.codigo) && y.conta_id === x.conta_id && y.mes === mes); })
          .concat(linhas.length ? [{ codigo: x.codigo, conta_id: x.conta_id, mes: mes, total: c.total, regra: c.regra, falta: c.falta }] : []);
      }
    });
  }
  function ctSalvarDepois() {
    clearTimeout(CT.salvarTimer);
    $("cb-salvo").textContent = "· salvando…";
    var banco = ctContaBanco(), mes = CT.mes, linhas = CT.linhas;
    CT.salvarTimer = setTimeout(function () {
      if (!banco) return;
      ctSalvarMes(mes, linhas, banco).then(function () { $("cb-salvo").textContent = "· salvo agora"; },
        function (e) { $("cb-salvo").textContent = "· NÃO SALVOU"; ctMsg("Não salvou os lançamentos: " + e.message); });
    }, 1200);
  }
  function ctLerArquivos(files) {
    if (!files.length || !CT.emp) return;
    ctMsg("");
    var lidos = Array.prototype.map.call(files, function (f) {
      return f.arrayBuffer().then(function (buf) {
        var txt = ctDecodificar(buf);
        var r = /<OFX>|OFXHEADER/i.test(txt) ? ctLerOfx(txt) : ctLerCsv(txt);
        r.nome = f.name;
        return r;
      });
    });
    Promise.all(lidos).then(function (rs) {
      var idents = {}, todas = [], saldos = 0, info = null;
      rs.forEach(function (r) {
        if (r.identTxt) { idents[r.identTxt] = 1; info = r.info; }
        r.linhas.forEach(function (l) { if (CT_SALDO.test(ctNorm(l.hist))) saldos++; else todas.push(l); });
      });
      if (!todas.length) { ctMsg("Não achei lançamentos nesse arquivo. Confira se é o OFX ou uma planilha com data, histórico e valor."); return; }
      var lista = Object.keys(idents);
      if (lista.length > 1) { ctMsg("Os arquivos escolhidos são de contas diferentes. Importe uma conta por vez."); return; }
      return (lista.length ? ctHash(lista[0]) : Promise.resolve("")).then(function (h) {
        var achou = ctContaDoOfx(info, h), banco = ctContaBanco();
        if (achou && achou !== banco) {
          if ((achou.tipo || "banco") !== CT.modo) ctMostrarSub(achou.tipo === "cartao" ? "cartao" : "extrato");
          $("cb-conta").value = achou.id; banco = achou;
          toast("Conta reconhecida pelo arquivo: " + ctContaTitulo(achou) + ".");
        }
        if (!banco) { ctMsg("Cadastre a conta em Agência bancária antes de importar."); return; }
        if (!achou && info && (banco.numero || banco.ident) && !confirm("Este arquivo parece ser de OUTRA conta (agência/conta do arquivo diferente de \"" + banco.apelido + "\").\n\nImportar mesmo assim nesta conta?")) return;
        // separa por mês e junta com o que já estava salvo
        var porMes = {};
        todas.forEach(function (l) { (porMes[l.data.slice(0, 7)] = porMes[l.data.slice(0, 7)] || []).push(l); });
        var meses = Object.keys(porMes).sort(), novos = 0, repetidos = 0;
        return Promise.all(meses.map(function (m) {
          return api("/api/contabil/extrato?codigo=" + encodeURIComponent(CT.emp.codigo) + "&conta=" + encodeURIComponent(banco.id) + "&mes=" + m)
            .then(function (r) { return [m, (r.linhas || []).map(ctDeSalvo)]; });
        })).then(function (atuais) {
          var fila = Promise.resolve();
          atuais.forEach(function (par) { fila = fila.then(function () {
            var m = par[0], ls = par[1], vistos = {};
            ls.forEach(function (l) { vistos[ctChave(l)] = 1; });
            porMes[m].forEach(function (l) {
              var k = ctChave(l);
              if (vistos[k]) { repetidos++; return; }
              vistos[k] = 1; novos++;
              ls.push({ data: l.data, hist: ctMascarar(l.hist), valor: l.valor, fitid: l.fitid, conta: "", historico: "", comp: "", origem: "", regra: null, nota: null });
            });
            ls.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : 0; });
            return ctCarregarNotas(ctMesSoma(m, -4), ctMesSoma(m, 1)).then(function () {
              ctAplicarRegras(banco, ls, m);
              return ctSalvarMes(m, ls, banco);
            });
          }); });
          return fila;
        }).then(function () {
          if (h && !banco.ident) ctSalvarConta(Object.assign({}, banco, { ident: h })).catch(function () { /* sem problema */ });
          CT.mes = meses[meses.length - 1]; $("cb-mes").value = CT.mes;
          $("cb-arq-info").textContent = novos + " lançamentos novos em " + meses.map(ctMesBr).join(", ") +
            (repetidos ? " · " + repetidos + " já estavam salvos" : "") + (saldos ? " · " + saldos + " linhas de saldo ignoradas" : "");
          return ctCarregarMes();
        });
      });
    }).catch(function (e) { ctMsg("Não consegui importar: " + e.message); }).then(function () { $("cb-arquivos").value = ""; });
  }

  // ---- notas fiscais (das pastas do Drive, via site; e XML avulso)
  function ctNotaDeResumo(n) {
    return { tipo: n.t, numero: n.n, data: n.d, dir: n.s, doc: n.doc || "", nome: n.nome || "", valor: n.v,
             parcelas: (n.p || []).map(function (p) { return { venc: p[0], valor: p[1] }; }), chave: n.k || "", usada: 0 };
  }
  function ctCarregarNotas(de, ate) {
    if (!CT.emp) return Promise.resolve();
    var falta = [], m = de;
    while (m <= ate) { if (!CT.notas[m]) falta.push(m); m = ctMesSoma(m, 1); }
    if (!falta.length) return Promise.resolve();
    var emp = CT.emp;
    return api("/api/contabil/notas?codigo=" + encodeURIComponent(emp.codigo) + "&de=" + falta[0] + "&ate=" + falta[falta.length - 1]).then(function (r) {
      if (CT.emp !== emp) return;
      falta.forEach(function (mm) { CT.notas[mm] = ((r.meses || {})[mm] || []).map(ctNotaDeResumo); });
    }, function () { falta.forEach(function (mm) { CT.notas[mm] = CT.notas[mm] || []; }); });
  }
  function ctNotasJanela(mes) {
    var r = [];
    for (var k = -4; k <= 1; k++) r = r.concat(CT.notas[ctMesSoma(mes, k)] || []);
    return r.concat(CT.notasExtra);
  }
  function ctTag(raiz, caminho) {
    var n = raiz;
    caminho.split("/").forEach(function (p) { if (n) n = n.getElementsByTagNameNS("*", p)[0] || null; });
    return n ? n.textContent.trim() : "";
  }
  function ctLerNota(txt) {
    if (/<!DOCTYPE|<!ENTITY/i.test(txt)) return null;
    var doc = new DOMParser().parseFromString(txt, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return null;
    var cnpjEmp = digitos(CT.emp.cnpj), r = null, inf;
    var docDe = function (no) { return no ? (ctTag(no, "CNPJ") || ctTag(no, "CPF")) : ""; };
    if ((inf = doc.getElementsByTagNameNS("*", "infNFe")[0])) {
      var emit = inf.getElementsByTagNameNS("*", "emit")[0], dest = inf.getElementsByTagNameNS("*", "dest")[0];
      var saida = docDe(emit) === cnpjEmp, outro = saida ? dest : emit;
      r = { tipo: ctTag(inf, "ide/mod") === "65" ? "NFC-e" : "NF-e", numero: ctTag(inf, "ide/nNF"), data: ctData(ctTag(inf, "ide/dhEmi") || ctTag(inf, "ide/dEmi")),
        dir: saida ? "S" : "E", doc: docDe(outro), nome: outro ? ctTag(outro, "xNome") : "", valor: parseFloat(ctTag(inf, "total/ICMSTot/vNF")) || 0, parcelas: [],
        chave: (inf.getAttribute("Id") || "").replace(/\D/g, "") };
      Array.prototype.forEach.call(inf.getElementsByTagNameNS("*", "dup"), function (d) {
        var v = parseFloat(ctTag(d, "vDup")); if (v) r.parcelas.push({ venc: ctData(ctTag(d, "dVenc")), valor: v });
      });
      if (docDe(emit) !== cnpjEmp && docDe(dest) !== cnpjEmp) r.alheia = true;
    } else if ((inf = doc.getElementsByTagNameNS("*", "infCte")[0])) {
      var em = inf.getElementsByTagNameNS("*", "emit")[0], sai = docDe(em) === cnpjEmp;
      r = { tipo: "CT-e", numero: ctTag(inf, "ide/nCT"), data: ctData(ctTag(inf, "ide/dhEmi")), dir: sai ? "S" : "E",
        doc: sai ? "" : docDe(em), nome: sai ? "" : ctTag(em, "xNome"), valor: parseFloat(ctTag(inf, "vPrest/vTPrest")) || 0, parcelas: [],
        chave: (inf.getAttribute("Id") || "").replace(/\D/g, "") };
    } else if ((inf = doc.getElementsByTagNameNS("*", "infNFSe")[0])) {
      var pr = inf.getElementsByTagNameNS("*", "emit")[0], to = doc.getElementsByTagNameNS("*", "toma")[0];
      var s2 = docDe(pr) === cnpjEmp, ou = s2 ? to : pr;
      r = { tipo: "NFS-e", numero: ctTag(inf, "nNFSe"), data: ctData(ctTag(doc.documentElement, "dhEmi") || ctTag(inf, "dhProc")), dir: s2 ? "S" : "E",
        doc: docDe(ou), nome: ou ? ctTag(ou, "xNome") : "", valor: parseFloat(ctTag(inf, "valores/vLiq")) || parseFloat(ctTag(doc.documentElement, "vServ")) || 0, parcelas: [],
        chave: (inf.getAttribute("Id") || "").replace(/\D/g, "") };
      if (docDe(pr) !== cnpjEmp && docDe(to) !== cnpjEmp) r.alheia = true;
    }
    if (!r || !r.valor || !r.data) return null;
    if (r.doc && r.doc.length === 11) { r.nome = String(r.nome || "").split(/\s+/)[0]; r.doc = ""; }
    r.usada = 0;
    return r;
  }
  function ctLerXmls(files) {
    if (!CT.emp) return;
    var xmls = Array.prototype.filter.call(files, function (f) { return /\.xml$/i.test(f.name); }).slice(0, 5000);
    Promise.all(xmls.map(function (f) { return f.text().then(ctLerNota, function () { return null; }); })).then(function (rs) {
      var ja = {}, novas = 0;
      Object.keys(CT.notas).forEach(function (m) { CT.notas[m].forEach(function (n) { if (n.chave) ja[n.chave] = 1; }); });
      CT.notasExtra.forEach(function (n) { if (n.chave) ja[n.chave] = 1; });
      rs.forEach(function (n) { if (n && !n.alheia && !(n.chave && ja[n.chave])) { ja[n.chave] = 1; CT.notasExtra.push(n); novas++; } });
      $("cb-xml-info").textContent = novas + " notas avulsas somadas (valem só enquanto a página estiver aberta; o normal é salvar o XML na pasta FISCAL\\XML do cliente).";
      ctRenderNotas();
    });
  }
  function ctLigarNotas(linhas, mes) {
    var usadas = {}, notas = ctNotasJanela(mes);
    notas.forEach(function (n) { n.usada = 0; });
    linhas.forEach(function (l) {
      l.nota = null;
      var dir = l.valor < 0 ? "E" : "S", v = Math.abs(l.valor), melhor = null, dist = 1e9;
      notas.forEach(function (n, ni) {
        if (n.dir !== dir) return;
        var alvos = n.parcelas.length ? n.parcelas.map(function (p, pi) { return { v: p.valor, d: p.venc || n.data, k: ni + "-" + pi, venc: !!p.venc }; })
                                      : [{ v: n.valor, d: n.data, k: ni + "-x", venc: false }];
        alvos.forEach(function (a) {
          if (usadas[a.k] || Math.abs(a.v - v) > 0.009) return;
          var d = ctDias(l.data, a.d);
          if (a.venc ? Math.abs(d) > 15 : (d < -5 || d > 120)) return;
          if (Math.abs(d) < dist) { dist = Math.abs(d); melhor = { n: n, k: a.k }; }
        });
      });
      if (melhor) { usadas[melhor.k] = 1; l.nota = melhor.n; melhor.n.usada++; }
    });
  }
  function ctRenderNotas() {
    var mes = $("cb-notas-mes").value || CT.mes;
    var lista = (CT.notas[mes] || []).concat(CT.notasExtra.filter(function (n) { return n.data.slice(0, 7) === mes; }));
    var f = $("cb-notas-mostrar").value, b = ctNorm($("cb-notas-busca").value), bn = $("cb-notas-busca").value.replace(/[^\d,]/g, "");
    var tb = $("cb-notas"), n = 0;
    tb.textContent = "";
    lista.forEach(function (x) {
      if ((f === "E" || f === "S") && x.dir !== f) return;
      if (f === "usada" && !x.usada) return;
      if (f === "livre" && x.usada) return;
      if (b && ctNorm(x.nome).indexOf(b) < 0) return;
      if (bn && !b && String(x.numero).indexOf(bn) < 0 && ctMoeda(x.valor).replace(/\./g, "").indexOf(bn) < 0) return;
      if (++n > 1000) return;
      var tr = el("tr");
      tr.appendChild(el("td", { texto: x.tipo }));
      tr.appendChild(el("td", { texto: x.numero }));
      tr.appendChild(el("td", { texto: ctDataBr(x.data) }));
      tr.appendChild(el("td", { texto: x.dir === "E" ? "Entrada" : "Saída" }));
      tr.appendChild(el("td", { texto: x.nome || "(sem nome)" }));
      tr.appendChild(el("td", { classe: "num", texto: ctMoeda(x.valor) }));
      tr.appendChild(el("td", { classe: "mini", texto: x.parcelas.map(function (p) { return ctDataBr(p.venc) + " " + ctMoeda(p.valor); }).join(" · ") }));
      tr.appendChild(el("td", {}, [x.usada ? el("span", { classe: "cb-tag cb-tag-regra", texto: "ligada" }) : el("span", { classe: "mini", texto: "—" })]));
      tb.appendChild(tr);
    });
    $("cb-notas-vazio").hidden = !!n;
  }

  // ---- regras
  function ctRegraPara(l, banco) {
    var textos = [ctNorm(l.hist)];
    if (l.nota && l.nota.nome) textos.push(ctNorm(l.nota.nome));
    var tipo = ctTipo(l), melhor = null, bid = banco ? banco.id : "";
    var nota = function (r) { return (r.conta_id ? 1000 : 0) + ctNorm(r.texto).length; };
    CT.regras.forEach(function (r) {
      if (r.tipo !== "A" && r.tipo !== tipo) return;
      if (r.conta_id && r.conta_id !== bid) return;
      var t = ctNorm(r.texto);
      if (!t || !textos.some(function (h) { return h.indexOf(t) >= 0; })) return;
      if (!melhor || nota(r) > nota(melhor)) melhor = r;
    });
    return melhor;
  }
  function ctAplicarRegras(banco, linhas, mes) {
    banco = banco || ctContaBanco(); linhas = linhas || CT.linhas; mes = mes || CT.mes;
    ctLigarNotas(linhas, mes);
    linhas.forEach(function (l) {
      if (l.origem === "manual") return;
      var r = ctRegraPara(l, banco);
      l.regra = r;
      l.origem = r ? "regra" : "";
      l.conta = r ? String(r.conta) : "";
      l.historico = r && r.historico ? String(r.historico) : "";
    });
  }
  function ctComplemento(l) {
    if (l.comp) return l.comp;
    if (l.regra && l.regra.complemento) return l.regra.complemento;
    if (l.nota) return (l.nota.dir === "E" ? "PAGTO " : "RECEB ") + l.nota.tipo + " " + l.nota.numero + (l.nota.nome ? " " + l.nota.nome : "");
    return ctMascarar(l.hist);
  }
  function ctSalvarRegra(r) {
    return api("/api/contabil/regra", { regra: r }).then(function (x) {
      var nova = x.regra || r;
      CT.regras = CT.regras.filter(function (y) { return y.id !== nova.id; }).concat([nova]);
      ctRenderRegras();
      return nova;
    });
  }
  function ctLembrar(l) {
    var conta = ctInt(l.conta);
    if (!conta || !CT.emp) return;
    var banco = ctContaBanco();
    if (CT.plano && !CT.planoMapa[conta]) { toast("A conta " + conta + " não está no plano de contas: a regra não foi salva."); return; }
    if (banco && conta === banco.conta) { toast("Essa é a própria conta do banco: a regra não foi salva."); return; }
    var texto = (l.nota && ctNorm(l.nota.nome).length >= 4 ? ctNorm(l.nota.nome) : ctNorm(l.hist)).slice(0, 120);
    if (texto.length < 2) { toast("Esse histórico só tem números: crie a regra à mão, na aba Regras."); return; }
    var tipo = ctTipo(l);
    var existe = CT.regras.filter(function (r) { return ctNorm(r.texto) === texto && r.tipo === tipo && !r.conta_id; })[0];
    ctSalvarRegra({ id: existe ? existe.id : "", codigo: CT.emp.codigo, texto: texto, tipo: tipo, conta: conta, conta_id: "",
      historico: ctInt(l.historico), complemento: existe ? existe.complemento : "" })
      .then(function () { toast("Regra salva: \"" + texto + "\" → conta " + conta + "."); },
            function (e) { toast("Não salvou a regra: " + e.message); });
  }

  // ---- tabela de lançamentos
  function ctNomeConta(c) { var p = CT.planoMapa[ctInt(c)]; return p ? p[2] : ""; }
  function ctProblema(l) {
    var c = ctInt(l.conta), banco = ctContaBanco();
    if (!c) return "falta";
    if (banco && c === banco.conta) return "igual";
    if (CT.plano && !CT.planoMapa[c]) return "plano";
    return "";
  }
  function ctContagem() {
    var ent = 0, sai = 0, c = ctContagemLinhas(CT.linhas);
    CT.linhas.forEach(function (l) { if (l.valor > 0) ent += l.valor; else sai -= l.valor; });
    $("cb-n-total").textContent = c.total; $("cb-n-regra").textContent = c.regra; $("cb-n-falta").textContent = c.falta;
    $("cb-n-ent").textContent = ctMoeda(ent); $("cb-n-sai").textContent = ctMoeda(sai);
    $("cb-gerar-info").textContent = c.falta ? c.falta + " lançamento(s) sem conta válida ficam de fora se gerar agora." : "Tudo classificado.";
    $("cb-excluir-sel").disabled = !CT.linhas.some(function (l) { return l.sel; });
  }
  function ctRenderLinhas() {
    var filtro = $("cb-mostrar").value, busca = ctNorm($("cb-busca").value), bv = $("cb-busca").value.replace(/[^\d,]/g, "");
    var tb = $("cb-linhas");
    tb.textContent = "";
    var mostradas = 0;
    CT.linhas.forEach(function (l, i) {
      l.i = i;
      var prob = ctProblema(l);
      if (filtro === "falta" && !prob) return;
      if (filtro === "regra" && l.origem !== "regra") return;
      if (filtro === "manual" && l.origem !== "manual") return;
      if (filtro === "nota" && !l.nota) return;
      if (busca && ctNorm(l.hist).indexOf(busca) < 0 && !(l.nota && ctNorm(l.nota.nome).indexOf(busca) >= 0)) return;
      if (bv && !busca && ctMoeda(l.valor).replace(/\./g, "").indexOf(bv) < 0) return;
      mostradas++;
      var tr = el("tr", { "data-i": String(i), classe: prob ? "cb-pendente" : "" });
      var sel = el("input", { type: "checkbox", "data-campo": "sel", "aria-label": "Selecionar o lançamento " + (i + 1) });
      sel.checked = !!l.sel;
      var conta = el("input", { type: "text", inputmode: "numeric", maxlength: "7", list: "cb-plano-lista", classe: "cb-in cb-in-conta", "data-campo": "conta", "aria-label": "Conta da linha " + (i + 1) });
      conta.value = l.conta;
      var hist = el("input", { type: "text", inputmode: "numeric", maxlength: "7", classe: "cb-in cb-in-hist", "data-campo": "historico", "aria-label": "Código do histórico da linha " + (i + 1), placeholder: $("cb-hist-padrao").value || "" });
      hist.value = l.historico;
      var comp = el("input", { type: "text", maxlength: "200", classe: "cb-in cb-in-comp", "data-campo": "comp", "aria-label": "Complemento da linha " + (i + 1), placeholder: ctComplemento(Object.assign({}, l, { comp: "" })) });
      comp.value = l.comp;
      var lem = el("input", { type: "checkbox", "data-campo": "lembrar", "aria-label": "Lembrar a conta desta linha nos próximos meses" });
      lem.checked = l.lembrar;
      var nota = prob === "falta" ? "falta a conta" : prob === "igual" ? "é a própria conta do banco" : prob === "plano" ? "não existe no plano" : ctNomeConta(l.conta);
      var histCel = el("td", { classe: "cb-hist" }, [l.hist || "(sem histórico)"]);
      if (l.origem === "regra") { histCel.appendChild(document.createTextNode(" ")); histCel.appendChild(el("span", { classe: "cb-tag cb-tag-regra", texto: "regra", title: "Regra: " + (l.regra ? l.regra.texto : "") })); }
      if (l.origem === "manual") { histCel.appendChild(document.createTextNode(" ")); histCel.appendChild(el("span", { classe: "cb-tag cb-tag-manual", texto: "mudado" })); }
      if (l.nota) { histCel.appendChild(document.createTextNode(" ")); histCel.appendChild(el("span", { classe: "cb-tag cb-tag-nota", texto: l.nota.tipo + " " + l.nota.numero, title: "Emitida em " + ctDataBr(l.nota.data) })); }
      if (l.nota && l.nota.nome) histCel.appendChild(el("span", { classe: "cb-nome", texto: l.nota.nome }));
      tr.appendChild(el("td", { classe: "cb-centro" }, [sel]));
      tr.appendChild(el("td", { classe: "cb-data", texto: ctDataBr(l.data) }));
      tr.appendChild(histCel);
      tr.appendChild(el("td", { classe: "num " + (l.valor < 0 ? "cb-saida" : "cb-entrada"), texto: (l.valor < 0 ? "− " : "+ ") + ctMoeda(l.valor) }));
      tr.appendChild(el("td", {}, [conta, el("span", { classe: "cb-nome" + (prob ? " cb-erro" : ""), texto: nota })]));
      tr.appendChild(el("td", {}, [hist]));
      tr.appendChild(el("td", {}, [comp]));
      tr.appendChild(el("td", { classe: "cb-centro" }, [lem]));
      tb.appendChild(tr);
    });
    $("cb-vazio").hidden = !!mostradas;
    $("cb-sel-todos").checked = false;
    ctContagem();
  }
  function ctMudouLinha(ev) {
    var inp = ev.target, tr = inp.closest("tr");
    if (!tr || !inp.dataset.campo) return;
    var l = CT.linhas[parseInt(tr.dataset.i, 10)], campo = inp.dataset.campo;
    if (!l) return;
    if (campo === "sel") { l.sel = inp.checked; ctContagem(); return; }
    if (campo === "lembrar") { l.lembrar = inp.checked; if (l.lembrar) ctLembrar(l); return; }
    var v = inp.value.trim();
    if ((campo === "conta" || campo === "historico") && v && !/^\d{1,7}$/.test(v)) { toast("Use só números (código reduzido da Domínio)."); inp.value = l[campo]; return; }
    l[campo] = v;
    if (campo !== "comp") {
      l.origem = "manual";
      if (campo === "conta") {
        l.lembrar = !!v;
        var chave = ctNorm(l.hist), tipo = ctTipo(l), nomeNota = l.nota ? ctNorm(l.nota.nome) : "";
        CT.linhas.forEach(function (o) {
          if (o === l || o.origem === "manual" || ctTipo(o) !== tipo) return;
          var igual = ctNorm(o.hist) === chave || (nomeNota && o.nota && ctNorm(o.nota.nome) === nomeNota);
          if (igual) { o.conta = v; o.historico = l.historico; o.origem = "manual"; }
        });
      }
      if (l.lembrar) ctLembrar(l);
      ctRenderManter();
    }
    ctSalvarDepois();
  }
  function ctRenderManter() {
    setTimeout(function () {
      var a = document.activeElement, tr = a && a.closest ? a.closest("#cb-linhas tr") : null;
      var alvo = tr ? [tr.dataset.i, a.dataset.campo] : null;
      ctRenderLinhas();
      if (alvo) {
        var n = document.querySelector('#cb-linhas tr[data-i="' + alvo[0] + '"] [data-campo="' + alvo[1] + '"]');
        if (n) n.focus();
      }
    }, 0);
  }

  // ---- arquivo da Domínio (leiaute 19)
  function ctAscii(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, " ").toUpperCase(); }
  function ctZeros(n, tam) { var s = String(Math.max(0, Math.round(n || 0))); return s.length > tam ? s.slice(-tam) : ("0000000000000000".slice(0, tam - s.length) + s); }
  function ctEsp(s, tam) { s = ctAscii(s).slice(0, tam); return s + new Array(tam - s.length + 1).join(" "); }
  function ctMontarTxt(linhas, banco, histPadrao) {
    var cnpj = digitos(CT.emp.cnpj);
    var datas = linhas.map(function (l) { return l.data; }).sort();
    var out = [];
    out.push("01" + ctZeros(ctInt(CT.emp.codigo) || CT.emp.codigo, 7) + ctEsp(cnpj, 14) + ctDataBr(datas[0]) + ctDataBr(datas[datas.length - 1]) +
             "N" + "05" + "00000" + "1" + "17");
    var seq = 0;
    linhas.forEach(function (l) {
      var c = ctInt(l.conta), deb = l.valor >= 0 ? banco.conta : c, cred = l.valor >= 0 ? c : banco.conta;
      seq++;
      out.push("02" + ctZeros(seq, 7) + "X" + ctDataBr(l.data) + ctEsp("ROBO CONTABIL STAFF", 30) + ctEsp("", 100));
      seq++;
      out.push("03" + ctZeros(seq, 7) + ctZeros(deb, 7) + ctZeros(cred, 7) + ctZeros(Math.round(Math.abs(l.valor) * 100), 15) +
               ctZeros(ctInt(l.historico) || histPadrao, 7) + ctEsp(ctComplemento(l), 512) + ctZeros(0, 7) + ctEsp("", 100));
    });
    out.push("99" + new Array(99).join("9"));
    return out.join("\r\n") + "\r\n";
  }
  function ctBaixar(nome, conteudo, tipo) {
    var bytes = typeof conteudo === "string" && tipo === "text/plain"
      ? Uint8Array.from(conteudo, function (ch) { return ch.charCodeAt(0) & 0xFF; }) : conteudo;
    var url = URL.createObjectURL(new Blob([bytes], { type: tipo }));
    var a = el("a", { href: url, download: nome });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function ctNomeArquivo(ext, extra) {
    var banco = ctContaBanco();
    return CT.emp.codigo + " - " + extra + (banco ? " " + ctAscii(banco.apelido).replace(/[^A-Z0-9 ]/g, "").trim() : "") + " - " + CT.mes + "." + ext;
  }
  function ctGerar() {
    var banco = ctContaBanco();
    if (!banco) { ctMsg("Escolha (ou cadastre) a conta desta empresa na Domínio."); return; }
    if (!digitos(CT.emp.cnpj)) { ctMsg("Esta empresa está sem CNPJ na lista de Clientes: corrija lá antes de gerar."); return; }
    var ok = CT.linhas.filter(function (l) { return !ctProblema(l); });
    var fora = CT.linhas.length - ok.length;
    if (!ok.length) { ctMsg("Nenhum lançamento tem conta válida ainda."); return; }
    if (fora && !confirm(fora + " lançamento(s) sem conta válida vão ficar de fora.\n\nGerar o arquivo só com os " + ok.length + " classificados?")) return;
    ctBaixar(ctNomeArquivo("txt", "LANCAMENTOS"), ctMontarTxt(ok, banco, ctInt($("cb-hist-padrao").value)), "text/plain");
    var regra = ok.filter(function (l) { return l.origem === "regra"; }).length, meses = {};
    meses[CT.mes] = { n: ok.length, regra: regra };
    var datas = ok.map(function (l) { return l.data; }).sort();
    api("/api/contabil/exportacao", { exportacao: { codigo: CT.emp.codigo, conta_id: banco.id, conta_nome: ctContaTitulo(banco).slice(0, 80),
      periodo_ini: datas[0], periodo_fim: datas[datas.length - 1], total: ok.length, regra: regra, meses: meses } })
      .then(function (r) { CT.exportacoes.unshift(r.exportacao || { conta_id: banco.id, periodo_ini: datas[0], periodo_fim: datas[datas.length - 1], atualizado_em: new Date().toISOString() }); },
            function () { /* só para a visão geral */ });
    toast("Arquivo baixado: importe na Domínio em Utilitários → Importação → Importador.");
  }
  function ctConferencia() {
    var banco = ctContaBanco(), sep = ";";
    var q = function (s) { s = String(s == null ? "" : s); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var linhas = [["Data", "Historico", "Valor", "Debito", "Credito", "Nome da conta", "Cod. historico", "Complemento", "Nota", "Origem", "Situacao"].join(sep)];
    CT.linhas.forEach(function (l) {
      var c = ctInt(l.conta), b = banco ? banco.conta : "", prob = ctProblema(l);
      linhas.push([ctDataBr(l.data), q(l.hist), l.valor.toFixed(2).replace(".", ","), l.valor >= 0 ? b : c || "", l.valor >= 0 ? c || "" : b,
        q(ctNomeConta(l.conta)), l.historico || "", q(ctComplemento(l)), q(l.nota ? l.nota.tipo + " " + l.nota.numero : ""), l.origem || "",
        prob === "falta" ? "sem conta" : prob === "igual" ? "conta do banco" : prob === "plano" ? "fora do plano" : "ok"].join(sep));
    });
    ctBaixar(ctNomeArquivo("csv", "CONFERENCIA"), "﻿" + linhas.join("\r\n"), "text/csv;charset=utf-8");
  }

  // ---- visão geral da empresa
  // altura pelo CSSOM: a página proíbe o atributo style (política de segurança)
  function ctAltura(n, pct) { n.style.height = pct + "%"; return n; }
  // ---- quadro de cada conta na Visão geral (cabeçalho escuro + gráfico dos meses)
  var CT_VC_TUDO = {};
  function ctCardConta(c, meses, ult) {
    var lista = Object.keys(meses).sort(), tudo = !!CT_VC_TUDO[c.id], mostrar = tudo ? lista : lista.slice(-6);
    var tot = 0, falta = 0;
    lista.forEach(function (m) { tot += meses[m].n || 0; falta += meses[m].falta || 0; });
    var pctTot = tot ? Math.round((tot - falta) * 100 / tot) : 0;
    var sig = c.banco && c.banco !== "000" ? (ctBancoNome(c.banco) || c.banco) : (c.tipo === "cartao" ? "Cartão" : "Conta");
    var num = ctNumConta(c), det = [c.agencia ? "Agência " + c.agencia : "", num ? "Conta " + num : ""].filter(Boolean).join(" · ");
    var titulo = (c.tipo === "cartao" ? "Cartão " : "") + (ctNorm(c.apelido).indexOf(ctNorm(sig)) === 0 ? c.apelido : sig + " · " + c.apelido);
    var card = el("section", { classe: "cb-vc" });
    card.appendChild(el("header", { classe: "cb-vc-topo" }, [
      el("span", { classe: "cb-vc-sigla", texto: sig.length > 10 ? sig.split(/\s+/).filter(function (w) { return w.length > 2; }).map(function (w) { return w[0]; }).join("").toUpperCase() + (/nordeste/i.test(sig) ? "B" : "") : sig }),
      el("div", { classe: "cb-vc-tit" }, [
        el("strong", { texto: titulo }),
        el("span", { texto: (det ? det + " · " : "") + "Conta contábil " + c.conta + (CT.planoMapa[c.conta] ? " · " + CT.planoMapa[c.conta][2] : "") })
      ]),
      el("button", { type: "button", classe: "btn cb-vc-abrir", "data-cbabrir": c.id, texto: c.tipo === "cartao" ? "Abrir fatura" : "Abrir extrato" })
    ]));
    var corpo = el("div", { classe: "cb-vc-corpo" });
    corpo.appendChild(el("div", { classe: "cb-vc-resumo" }, [
      el("div", { classe: "cb-vc-num" }, [el("strong", { texto: tot.toLocaleString("pt-BR") }), el("span", { texto: tot === 1 ? "lançamento" : "lançamentos" })]),
      el("div", { classe: "cb-vc-num" }, [el("strong", { texto: tot ? pctTot + "%" : "–" }), el("span", { texto: "com conta" })]),
      el("div", { classe: "cb-vc-num" + (falta ? " cb-vc-num-alerta" : "") }, [el("strong", { texto: String(falta) }), el("span", { texto: "sem conta" })]),
      el("div", { classe: "cb-vc-num cb-vc-ult" }, ult
        ? [el("strong", { texto: ctDataBr(String(ult.atualizado_em).slice(0, 10)) }), el("span", { texto: "último arquivo · " + ctDataBr(ult.periodo_ini) + " a " + ctDataBr(ult.periodo_fim) })]
        : [el("strong", { texto: "–" }), el("span", { texto: "nenhum arquivo gerado" })]),
      el("p", { classe: "cb-vc-leg" }, [el("i", { classe: "cb-vc-leg-sem" }), "Sem conta", el("i", { classe: "cb-vc-leg-com" }), "Com conta"])
    ]));
    if (!lista.length) {
      corpo.appendChild(el("p", { classe: "cb-vc-vazio", texto: "Nenhum extrato importado ainda." }));
    } else {
      var max = 1; mostrar.forEach(function (m) { max = Math.max(max, meses[m].n || 0); });
      var graf = el("div", { classe: "cb-vc-graf" + (mostrar.length > 6 ? " cb-vc-graf-rola" : ""), role: "list", "aria-label": "Lançamentos por mês" });
      mostrar.forEach(function (m) {
        var x = meses[m], n = x.n || 0, sem = x.falta || 0, pct = n ? Math.round((n - sem) * 100 / n) : 0;
        var bar = el("span", { classe: "cb-vc-barra" }, [
          ctAltura(el("span", { classe: "cb-vc-sem" }), n ? Math.round(sem * 100 / n) : 0),
          ctAltura(el("span", { classe: "cb-vc-com" }), pct)
        ]);
        ctAltura(bar, Math.max(8, Math.round(n * 100 / max)));
        graf.appendChild(el("button", { type: "button", classe: "cb-vc-col", role: "listitem", "data-cbabrir": c.id, "data-mes": m,
          title: n + " lançamentos em " + ctMesBr(m) + " · " + pct + "% com conta · clique para abrir o mês",
          "aria-label": ctMesBr(m) + ": " + n + " lançamentos, " + pct + " por cento com conta. Abrir o mês." }, [
          el("span", { classe: "cb-vc-n", texto: String(n) }),
          el("span", { classe: "cb-vc-trilho" }, [bar]),
          el("span", { classe: "cb-vc-pct" + (pct < 100 ? " cb-vc-pct-alerta" : ""), texto: pct + "%" }),
          el("span", { classe: "cb-vc-mes", texto: ctMesBr(m) })
        ]));
      });
      corpo.appendChild(graf);
      if (lista.length > 6) corpo.appendChild(el("button", { type: "button", classe: "cb-vc-mais", "data-vctudo": c.id,
        texto: tudo ? "Mostrar só os últimos 6 meses" : "Ver todos os " + lista.length + " meses" }));
    }
    card.appendChild(corpo);
    return card;
  }
  function ctRenderVisao() {
    var cod = String(CT.emp.codigo), ext = (CT.resumo ? CT.resumo.extratos : []).filter(function (x) { return String(x.codigo) === cod; });
    var nn = 0;
    Object.keys(CT.notas).forEach(function (m) { nn += CT.notas[m].length; });
    $("cb-v-contas").textContent = CT.contas.length;
    $("cb-v-regras").textContent = CT.regras.length;
    $("cb-v-notas").textContent = nn;
    $("cb-v-arqs").textContent = CT.exportacoes.length;
    var box = $("cb-v-cards");
    box.textContent = "";
    $("cb-v-vazio").hidden = !!CT.contas.length;
    CT.contas.forEach(function (c) {
      var meses = {};
      ext.filter(function (x) { return x.conta_id === c.id; }).forEach(function (x) { meses[x.mes] = { n: x.total, regra: x.regra, falta: x.falta }; });
      var ult = CT.exportacoes.filter(function (x) { return x.conta_id === c.id; })
        .sort(function (a, b) { return String(b.atualizado_em) < String(a.atualizado_em) ? -1 : 1; })[0];
      box.appendChild(ctCardConta(c, meses, ult));
    });
    var nm = {};
    Object.keys(CT.notas).forEach(function (m) { if (CT.notas[m].length) nm[m] = { n: 0, regra: 0, falta: 0, notas: CT.notas[m].length }; });
    if (Object.keys(nm).length) {
      var cn = el("section", { classe: "painel-lista cb-vcard" }, [el("div", { classe: "cb-vtopo" }, [
        el("div", {}, [el("span", { classe: "cb-banco-sel", texto: "NF" }), el("strong", { texto: " Notas fiscais (pastas do Drive)" })]),
        el("button", { type: "button", classe: "btn btn-sec", "data-cbir": "notas", texto: "Ver notas" })])]);
      ctBarras(nm, cn);
      box.appendChild(cn);
    }
  }

  // ---- tabela de regras
  var CT_EDITANDO = null;
  var CT_RG = { ord: "texto", dir: 1, pag: 0, sel: {} };
  var CT_RG_TIPOS = { A: ["Entradas e saídas", "cb-rg-tag-ambos"], E: ["Entrada", "cb-rg-tag-entrada"], S: ["Saída", "cb-rg-tag-saida"] };
  function ctIcone(nome) {
    var NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
    var d = { editar: "M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4", excluir: "M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3" }[nome];
    var path = document.createElementNS(NS, "path"); path.setAttribute("d", d);
    svg.appendChild(path); return svg;
  }
  function ctRgNomeBanco(id) { var c = CT.contas.filter(function (x) { return x.id === id; })[0]; return c ? ctContaTitulo(c) : "(conta removida)"; }
  function ctRgFiltradas() {
    var b = ctNorm($("cb-regras-busca").value), fc = $("cb-rg-f-conta").value.trim(), fcn = ctNorm(fc), fcd = fc.replace(/\D/g, "");
    var ft = $("cb-rg-f-tipo").value, fcb = $("cb-regras-cb").value;
    var ls = CT.regras.filter(function (r) {
      if (b && ctNorm(r.texto).indexOf(b) < 0 && ctNorm(r.complemento || "").indexOf(b) < 0) return false;
      if (fc) {
        var nome = CT.planoMapa[r.conta] ? ctNorm(CT.planoMapa[r.conta][2]) : "";
        if (!(fcd && String(r.conta).indexOf(fcd) === 0) && !(fcn && nome.indexOf(fcn) >= 0)) return false;
      }
      if (ft && r.tipo !== ft) return false;
      if (fcb !== "*" && (r.conta_id || "") !== fcb) return false;
      return true;
    });
    var chave = {
      texto: function (r) { return ctNorm(r.texto); }, tipo: function (r) { return r.tipo; }, conta: function (r) { return r.conta; },
      banco: function (r) { return r.conta_id ? ctNorm(ctRgNomeBanco(r.conta_id)) : ""; }
    }[CT_RG.ord];
    return ls.sort(function (a, c) {
      var x = chave(a), y = chave(c);
      var v = typeof x === "number" ? x - y : String(x).localeCompare(String(y));
      return (v || ctNorm(a.texto).localeCompare(ctNorm(c.texto))) * CT_RG.dir;
    });
  }
  function ctRenderRegras() {
    var tb = $("cb-regras"), todas = ctRgFiltradas(), porPag = parseInt($("cb-rg-porpag").value, 10) || 50;
    var paginas = Math.max(1, Math.ceil(todas.length / porPag));
    if (CT_RG.pag >= paginas) CT_RG.pag = paginas - 1;
    var ini = CT_RG.pag * porPag, pag = todas.slice(ini, ini + porPag);
    tb.textContent = "";
    pag.forEach(function (r) {
      var t = CT_RG_TIPOS[r.tipo] || [r.tipo, "cb-rg-tag-ambos"], nome = CT.planoMapa[r.conta] ? CT.planoMapa[r.conta][2] : "";
      var tr = el("tr", { "data-regra-linha": r.id, classe: (CT_EDITANDO === r.id ? "cb-rg-editando " : "") + (CT_RG.sel[r.id] ? "cb-rg-marcada" : "") });
      var ck = el("input", { type: "checkbox", "data-rgsel": r.id, "aria-label": "Marcar a regra " + r.texto });
      ck.checked = !!CT_RG.sel[r.id];
      tr.appendChild(el("td", { classe: "cb-rg-col-sel" }, [ck]));
      tr.appendChild(el("td", { classe: "cb-rg-texto", "data-rotulo": "Contém" }, [
        el("span", { classe: "cb-rg-texto-1", texto: r.texto }),
        r.complemento ? el("span", { classe: "cb-rg-comp", texto: "Complemento: " + r.complemento }) : null
      ]));
      tr.appendChild(el("td", { "data-rotulo": "Vale para" }, [el("span", { classe: "cb-rg-tag " + t[1], texto: t[0] })]));
      tr.appendChild(el("td", { "data-rotulo": "Contrapartida" }, [
        el("span", { classe: "cb-rg-cod", texto: String(r.conta) }),
        nome ? el("span", { classe: "cb-rg-nome", texto: nome }) : (CT.plano ? el("span", { classe: "cb-rg-nome cb-rg-alerta", texto: "fora do plano" }) : null),
        r.historico ? el("span", { classe: "cb-rg-nome", texto: "Histórico " + r.historico }) : null
      ]));
      tr.appendChild(el("td", { "data-rotulo": "Conta bancária" }, [
        r.conta_id ? el("span", { classe: "cb-rg-banco", texto: ctRgNomeBanco(r.conta_id) }) : el("span", { classe: "cb-rg-todas", texto: "Todas" })
      ]));
      var be = el("button", { type: "button", classe: "cb-rg-icone", "data-regra": r.id, "data-acao": "editar", title: "Editar", "aria-label": "Editar a regra " + r.texto }, [ctIcone("editar")]);
      var bx = el("button", { type: "button", classe: "cb-rg-icone cb-rg-icone-perigo", "data-regra": r.id, "data-acao": "excluir", title: "Excluir", "aria-label": "Excluir a regra " + r.texto }, [ctIcone("excluir")]);
      tr.appendChild(el("td", { classe: "cb-rg-col-acoes" }, [be, bx]));
      tb.appendChild(tr);
    });
    // cabeçalho: ordem
    Array.prototype.forEach.call(document.querySelectorAll(".cb-rg-ord"), function (b) {
      var on = b.dataset.ord === CT_RG.ord;
      b.closest("th").setAttribute("aria-sort", on ? (CT_RG.dir > 0 ? "ascending" : "descending") : "none");
      b.classList.toggle("cb-rg-ord-on", on); b.classList.toggle("cb-rg-ord-desc", on && CT_RG.dir < 0);
    });
    var marcadasPag = pag.filter(function (r) { return CT_RG.sel[r.id]; }).length;
    $("cb-rg-sel-todos").checked = !!pag.length && marcadasPag === pag.length;
    $("cb-rg-sel-todos").indeterminate = marcadasPag > 0 && marcadasPag < pag.length;
    var nSel = Object.keys(CT_RG.sel).length;
    $("cb-rg-lote").hidden = !nSel;
    $("cb-rg-lote-n").textContent = nSel + (nSel === 1 ? " regra marcada" : " regras marcadas");
    // rodapé
    $("cb-regras-vazio").hidden = !!CT.regras.length;
    $("cb-rg-nada").hidden = !CT.regras.length || !!todas.length;
    $("cb-rg-rodape").hidden = !todas.length;
    $("cb-rg-mostrando").textContent = todas.length ? "Mostrando " + (ini + 1) + "–" + (ini + pag.length) + " de " + todas.length + (todas.length !== CT.regras.length ? " (filtradas de " + CT.regras.length + ")" : "") : "";
    var nav = $("cb-rg-pag"); nav.textContent = "";
    if (paginas > 1) {
      var botao = function (rot, p, extra) {
        var bt = el("button", { type: "button", classe: "cb-rg-pagbtn" + (extra || ""), "data-pag": String(p), texto: rot });
        if (p === CT_RG.pag && !extra) bt.setAttribute("aria-current", "page");
        if (p < 0 || p >= paginas) bt.disabled = true;
        return bt;
      };
      nav.appendChild(botao("‹", CT_RG.pag - 1, " cb-rg-pagseta"));
      var vistos = {};
      [0, CT_RG.pag - 1, CT_RG.pag, CT_RG.pag + 1, paginas - 1].forEach(function (p, k, arr) {
        if (p < 0 || p >= paginas || vistos[p]) return;
        if (k > 0 && p - Math.max.apply(null, Object.keys(vistos).map(Number)) > 1) nav.appendChild(el("span", { classe: "cb-rg-reticencias", texto: "…" }));
        vistos[p] = 1; nav.appendChild(botao(String(p + 1), p));
      });
      nav.appendChild(botao("›", CT_RG.pag + 1, " cb-rg-pagseta"));
    }
    $("cb-regras-n").textContent = CT.regras.length ? CT.regras.length + (CT.regras.length === 1 ? " regra cadastrada" : " regras cadastradas") +
      " · " + CT.regras.filter(function (r) { return r.conta_id; }).length + " ligadas a uma conta bancária" : "Nenhuma regra ainda";
  }
  function ctRgAbrirForm(r) {
    CT_EDITANDO = r ? r.id : null;
    $("cb-nr-texto").value = r ? r.texto : ""; $("cb-nr-tipo").value = r ? r.tipo : "A"; $("cb-nr-conta").value = r ? r.conta : "";
    $("cb-nr-cb").value = r ? r.conta_id || "" : ""; $("cb-nr-hist").value = r && r.historico ? r.historico : ""; $("cb-nr-comp").value = r ? r.complemento || "" : "";
    $("cb-rg-form-titulo").textContent = r ? "Editando a regra “" + r.texto + "”" : "Nova regra";
    $("cb-nr-salvar").textContent = r ? "Salvar alterações" : "Adicionar regra";
    $("cb-form-regra").hidden = false; $("cb-form-regra").classList.toggle("cb-rg-form-editando", !!r);
    ctRgNomeConta(); ctRenderRegras();
    $("cb-form-regra").scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    $("cb-nr-texto").focus();
  }
  function ctRgNomeConta() {
    var c = ctInt($("cb-nr-conta").value), p = $("cb-nr-nome-conta");
    p.textContent = !c ? "" : CT.planoMapa[c] ? c + " · " + CT.planoMapa[c][2] : (CT.plano ? "A conta " + c + " não está no plano de contas." : "");
    p.classList.toggle("cb-rg-alerta", !!(c && CT.plano && !CT.planoMapa[c]));
  }
  function ctLimparFormRegra() {
    CT_EDITANDO = null;
    ["cb-nr-texto", "cb-nr-conta", "cb-nr-hist", "cb-nr-comp"].forEach(function (id) { $(id).value = ""; });
    $("cb-nr-tipo").value = "A"; $("cb-nr-cb").value = "";
    $("cb-nr-salvar").textContent = "Adicionar regra";
    $("cb-form-regra").hidden = true; $("cb-form-regra").classList.remove("cb-rg-form-editando");
    $("cb-nr-nome-conta").textContent = "";
    if (CT.regras) ctRenderRegras();
  }
  function ctReaplicar() { if (!CT.linhas.length) return; ctAplicarRegras(); ctRenderLinhas(); ctSalvarDepois(); }

  // ---- eventos
  CB_BANCOS.forEach(function (b) { $("cb-fc-banco").appendChild(el("option", { value: b[0], texto: (b[0] !== "000" ? b[0] + " · " : "") + b[1] })); });
  $("cb-empresa").addEventListener("change", ctEscolherEmpresa);
  $("cb-empresa").addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); ctEscolherEmpresa(); } });
  $("cb-ini-busca").addEventListener("input", ctRenderInicio);
  $("cb-ini-mostrar").addEventListener("change", ctRenderInicio);
  $("cb-grade").addEventListener("click", function (ev) {
    var c = ev.target.closest("[data-cbemp]");
    if (!c) return;
    var e = ctEmpresas().filter(function (x) { return String(x.codigo) === c.dataset.cbemp; })[0];
    if (e) ctAbrirEmpresa(e);
  });
  $("cb-voltar").addEventListener("click", ctMostrarInicio);
  $("cb-subabas").addEventListener("click", function (ev) { var b = ev.target.closest("[data-cbaba]"); if (b) ctMostrarSub(b.dataset.cbaba); });
  $("cb-empresa-area").addEventListener("click", function (ev) {
    var ir = ev.target.closest("[data-cbir]");
    if (ir) { ctMostrarSub(ir.dataset.cbir); if (ir.dataset.cbir === "contas") $("cb-fc-tipo").value = CT.modo; return; }
    var vt = ev.target.closest("[data-vctudo]");
    if (vt) { CT_VC_TUDO[vt.dataset.vctudo] = !CT_VC_TUDO[vt.dataset.vctudo]; ctRenderVisao(); return; }
    var ab = ev.target.closest("[data-cbabrir]");
    if (ab) {
      if (ab.dataset.mes) { CT.mes = ab.dataset.mes; $("cb-mes").value = ab.dataset.mes; }
      var c = CT.contas.filter(function (x) { return x.id === ab.dataset.cbabrir; })[0];
      if (!c) return;
      CT.modo = c.tipo === "cartao" ? "cartao" : "banco";
      $("cb-conta").value = c.id;
      ctRenderContas(c.id);
      ctMostrarSub(c.tipo === "cartao" ? "cartao" : "extrato");
      $("cb-conta").value = c.id; ctCarregarMes();
    }
  });
  $("cb-conta").addEventListener("change", function () { ctMsg(""); ctCarregarMes(); });
  $("cb-mes").addEventListener("change", function () { if (/^\d{4}-\d{2}$/.test(this.value)) { CT.mes = this.value; ctCarregarMes(); } });
  $("cb-notas-mes").addEventListener("change", function () {
    var m = this.value; if (!/^\d{4}-\d{2}$/.test(m)) return;
    ctCarregarNotas(m, m).then(ctRenderNotas);
  });
  $("cb-form-conta").addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (!CT.emp) return;
    var apelido = $("cb-fc-apelido").value.trim(), conta = ctInt($("cb-fc-conta").value);
    var agencia = $("cb-fc-agencia").value.trim(), numero = $("cb-fc-numero").value.trim();
    if (!apelido || !conta) { ctMsg("Preencha o nome e o código reduzido na Domínio (só números)."); return; }
    if (!/^[0-9Xx-]{0,10}$/.test(agencia) || !/^[0-9Xx-]{0,20}$/.test(numero)) { ctMsg("Na agência e na conta use só números (e o hífen do dígito)."); return; }
    if (CT.plano && !CT.planoMapa[conta]) { ctMsg("A conta " + conta + " não está no plano de contas."); return; }
    var antes = CB_EDIT_CONTA ? CT.contas.filter(function (x) { return x.id === CB_EDIT_CONTA; })[0] : null;
    ctSalvarConta({ id: CB_EDIT_CONTA || "", codigo: CT.emp.codigo, tipo: $("cb-fc-tipo").value, banco: $("cb-fc-banco").value,
      apelido: apelido, agencia: agencia, numero: numero, final: "", conta: conta, ident: antes ? antes.ident || "" : "" }).then(function () {
      ctMsg(""); ctLimparFormConta(); toast("Conta salva.");
    }, function (e) {
      ctMsg(/agencia|numero|column/i.test(e.message) ? "Falta rodar o SQL 16 (robô contábil v3) no Supabase." : "Não salvou a conta: " + e.message);
    });
  });
  $("cb-fc-cancelar").addEventListener("click", ctLimparFormConta);
  $("cb-contas").addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-conta]");
    if (!b) return;
    var c = CT.contas.filter(function (x) { return x.id === b.dataset.conta; })[0];
    if (!c) return;
    if (b.dataset.acao === "editar") {
      CB_EDIT_CONTA = c.id;
      $("cb-fc-tipo").value = c.tipo || "banco"; $("cb-fc-banco").value = c.banco || "000"; $("cb-fc-apelido").value = c.apelido;
      $("cb-fc-agencia").value = c.agencia || ""; $("cb-fc-numero").value = c.numero || ""; $("cb-fc-conta").value = c.conta;
      $("cb-fc-salvar").textContent = "Salvar"; $("cb-fc-cancelar").hidden = false; $("cb-fc-apelido").focus();
      return;
    }
    if (!confirm("Remover a conta \"" + ctContaTitulo(c) + "\" desta empresa?\n\nOs lançamentos já salvos dela e as regras continuam guardados.")) return;
    api("/api/contabil/conta/excluir", { id: c.id }).then(function () {
      CT.contas = CT.contas.filter(function (x) { return x.id !== c.id; });
      ctRenderContas(); ctRenderContasTabela(); ctPreencherContasRegra(); toast("Conta removida.");
    }, function (e) { ctMsg("Não removeu: " + e.message); });
  });
  $("cb-arquivos").addEventListener("change", function () { ctLerArquivos(this.files); });
  $("cb-xml").addEventListener("change", function () { ctLerXmls(this.files); this.value = ""; });
  $("cb-notas-mostrar").addEventListener("change", ctRenderNotas);
  $("cb-notas-busca").addEventListener("input", ctRenderNotas);
  $("cb-linhas").addEventListener("change", ctMudouLinha);
  $("cb-sel-todos").addEventListener("change", function () {
    var on = this.checked;
    Array.prototype.forEach.call(document.querySelectorAll('#cb-linhas [data-campo="sel"]'), function (c) { c.checked = on; CT.linhas[parseInt(c.closest("tr").dataset.i, 10)].sel = on; });
    ctContagem();
  });
  $("cb-excluir-sel").addEventListener("click", function () {
    var n = CT.linhas.filter(function (l) { return l.sel; }).length;
    if (!n || !confirm("Excluir " + n + " lançamento(s) selecionado(s) deste mês?\n\nPara voltar, é só importar o extrato de novo.")) return;
    CT.linhas = CT.linhas.filter(function (l) { return !l.sel; });
    ctRenderLinhas(); ctSalvarDepois();
    $("cb-sec-lanc").hidden = !CT.linhas.length; $("cb-sem-lanc").hidden = !!CT.linhas.length;
  });
  $("cb-mostrar").addEventListener("change", ctRenderLinhas);
  $("cb-busca").addEventListener("input", ctRenderLinhas);
  $("cb-hist-padrao").addEventListener("change", ctRenderLinhas);
  $("cb-ver-falta").addEventListener("click", function () { $("cb-mostrar").value = "falta"; ctRenderLinhas(); });
  $("cb-gerar").addEventListener("click", ctGerar);
  $("cb-conferencia").addEventListener("click", ctConferencia);
  $("cb-plano-busca").addEventListener("input", ctRenderPlano);
  ["cb-regras-busca", "cb-rg-f-conta"].forEach(function (id) { $(id).addEventListener("input", function () { CT_RG.pag = 0; ctRenderRegras(); }); });
  ["cb-regras-cb", "cb-rg-f-tipo", "cb-rg-porpag"].forEach(function (id) { $(id).addEventListener("change", function () { CT_RG.pag = 0; ctRenderRegras(); }); });
  $("cb-rg-limpar").addEventListener("click", function () {
    $("cb-regras-busca").value = ""; $("cb-rg-f-conta").value = ""; $("cb-rg-f-tipo").value = ""; $("cb-regras-cb").value = "*";
    CT_RG.pag = 0; ctRenderRegras();
  });
  $("cb-rg-nova").addEventListener("click", function () { ctRgAbrirForm(null); });
  $("cb-nr-fechar").addEventListener("click", ctLimparFormRegra);
  $("cb-nr-conta").addEventListener("input", ctRgNomeConta);
  $("cb-form-regra").addEventListener("keydown", function (ev) { if (ev.key === "Escape") ctLimparFormRegra(); });
  document.querySelector(".cb-rg-tabela thead").addEventListener("click", function (ev) {
    var b = ev.target.closest(".cb-rg-ord"); if (!b) return;
    if (CT_RG.ord === b.dataset.ord) CT_RG.dir = -CT_RG.dir; else { CT_RG.ord = b.dataset.ord; CT_RG.dir = 1; }
    ctRenderRegras();
  });
  $("cb-rg-pag").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-pag]"); if (!b || b.disabled) return;
    CT_RG.pag = parseInt(b.dataset.pag, 10); ctRenderRegras();
    document.querySelector(".cb-rg-wrap").scrollIntoView({ block: "start" });
  });
  $("cb-rg-sel-todos").addEventListener("change", function () {
    var on = this.checked;
    Array.prototype.forEach.call(document.querySelectorAll("#cb-regras [data-rgsel]"), function (c) { if (on) CT_RG.sel[c.dataset.rgsel] = 1; else delete CT_RG.sel[c.dataset.rgsel]; });
    ctRenderRegras();
  });
  $("cb-regras").addEventListener("change", function (ev) {
    var c = ev.target.closest("[data-rgsel]"); if (!c) return;
    if (c.checked) CT_RG.sel[c.dataset.rgsel] = 1; else delete CT_RG.sel[c.dataset.rgsel];
    ctRenderRegras();
  });
  $("cb-rg-desmarcar").addEventListener("click", function () { CT_RG.sel = {}; ctRenderRegras(); });
  $("cb-rg-excluir-sel").addEventListener("click", function () {
    var ids = Object.keys(CT_RG.sel).filter(function (id) { return CT.regras.some(function (r) { return r.id === id; }); });
    if (!ids.length || !confirm("Excluir " + ids.length + (ids.length === 1 ? " regra marcada" : " regras marcadas") + "?\n\nIsso não pode ser desfeito.")) return;
    var feitas = 0, erro = null, botao = this;
    botao.disabled = true;
    ids.reduce(function (pr, id) {
      return pr.then(function () {
        return api("/api/contabil/regra/excluir", { id: id }).then(function () {
          feitas++; CT.regras = CT.regras.filter(function (x) { return x.id !== id; }); delete CT_RG.sel[id];
        }, function (e) { erro = e; });
      });
    }, Promise.resolve()).then(function () {
      botao.disabled = false; ctRenderRegras(); ctReaplicar();
      if (erro) ctMsg("Excluí " + feitas + " de " + ids.length + ". Erro: " + erro.message); else toast(feitas + (feitas === 1 ? " regra excluída." : " regras excluídas."));
    });
  });
  $("cb-plano-arq").addEventListener("change", function () { if (CT.emp) ctCarregarPlano(this, CT.emp.codigo); });
  $("cb-plano-padrao-arq").addEventListener("change", function () { ctCarregarPlano(this, "PADRAO"); });
  $("cb-form-regra").addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (!CT.emp) return;
    var texto = ctNorm($("cb-nr-texto").value), conta = ctInt($("cb-nr-conta").value), cb = $("cb-nr-cb").value, tipo = $("cb-nr-tipo").value;
    if (texto.length < 2 || !conta) { ctMsg("Na regra, preencha o texto (sem números) e a contrapartida (código reduzido)."); return; }
    if (CT.plano && !CT.planoMapa[conta]) { ctMsg("A conta " + conta + " não está no plano de contas."); return; }
    var dup = CT.regras.filter(function (r) { return r.id !== (CT_EDITANDO || "") && ctNorm(r.texto) === texto && r.tipo === tipo && (r.conta_id || "") === cb; })[0];
    ctSalvarRegra({ id: CT_EDITANDO || (dup ? dup.id : ""), codigo: CT.emp.codigo, texto: texto, tipo: tipo, conta: conta, conta_id: cb,
      historico: ctInt($("cb-nr-hist").value), complemento: $("cb-nr-comp").value.trim() }).then(function () {
      ctMsg(""); ctLimparFormRegra(); ctReaplicar(); toast("Regra salva.");
    }, function (e) { ctMsg(/conta_id|column/i.test(e.message) ? "Falta rodar o SQL 16 (robô contábil v3) no Supabase." : "Não salvou a regra: " + e.message); });
  });
  $("cb-nr-cancelar").addEventListener("click", ctLimparFormRegra);
  $("cb-regras").addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-regra]");
    if (!b) return;
    var r = CT.regras.filter(function (x) { return x.id === b.dataset.regra; })[0];
    if (!r) return;
    if (b.dataset.acao === "editar") { ctRgAbrirForm(r); return; }
    var nome = CT.planoMapa[r.conta] ? " (" + CT.planoMapa[r.conta][2] + ")" : "";
    if (!confirm("Excluir a regra \u201c" + r.texto + "\u201d \u2192 conta " + r.conta + nome + "?")) return;
    var tr = b.closest("tr"); if (tr) tr.classList.add("cb-rg-saindo");
    api("/api/contabil/regra/excluir", { id: r.id }).then(function () {
      CT.regras = CT.regras.filter(function (x) { return x.id !== r.id; }); delete CT_RG.sel[r.id];
      if (CT_EDITANDO === r.id) ctLimparFormRegra();
      ctRenderRegras(); ctReaplicar(); toast("Regra excluída.");
    }, function (e) { if (tr) tr.classList.remove("cb-rg-saindo"); ctMsg("Não excluiu: " + e.message); });
  });
  document.addEventListener("painel:aba", function (ev) {
    if (ev.detail !== "cont") return;
    var ir = function () { ctPreencherEmpresas(); if (!CT.emp) ctCarregarResumo(); };
    if (DADOS.empresas) ir();
    else carregar().then(ir, function () { /* erro já aparece no topo */ });
  });


  window.PAINEL = { carregar: carregar, carregarRobo: carregarRobo, carregarSped: carregarSped, carregarRobos: carregarRobos, carregarNfa: carregarNfa, toast: toast, erroGeral: erroGeral };
  carregar().then(function () { return carregarRobo(); });
})();
