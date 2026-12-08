/* ===== AgyDesk v2.x Canlı Demo — Gerçek v2.x Görünümleri, 4 Evrensel Alan, Sıfır Kişisel Veri ===== */
(() => {
  const THEMES = [
    { id: 'obsidian',      name: 'Obsidian',       cat: 'Koyu',  bg: '#0f1110', cu: '#e0a458' },
    { id: 'forest',        name: 'Forest',         cat: 'Koyu',  bg: '#0f1713', cu: '#52b788' },
    { id: 'ergo-forest',   name: 'Forest Dusk ⇄',  cat: 'Koyu',  bg: '#171d1a', cu: '#88bc6e' },
    { id: 'gruvbox',       name: 'Gruvbox',        cat: 'Koyu',  bg: '#1b1d1d', cu: '#c99230' },
    { id: 'ergo-charcoal', name: 'Charcoal ⇄',     cat: 'Koyu',  bg: '#151412', cu: '#dfa844' },
    { id: 'nord',          name: 'Nord',           cat: 'Koyu',  bg: '#161b22', cu: '#6ea5d1' },
    { id: 'solarized',     name: 'Solarized',      cat: 'Koyu',  bg: '#00212b', cu: '#2aa198' },
    { id: 'tokyo',         name: 'Tokyo Night',    cat: 'Koyu',  bg: '#1c1e2a', cu: '#82aaff' },
    { id: 'cyberpunk',     name: 'Cyberpunk',      cat: 'Koyu',  bg: '#130e24', cu: '#f72585' },
    { id: 'ergo-rose',     name: 'Rosé Dusk ⇄',    cat: 'Koyu',  bg: '#1a1721', cu: '#d9919b' },
    { id: 'mono-dark',     name: 'Mono Dark',      cat: 'Koyu',  bg: '#000000', cu: '#ffffff' },
    { id: 'sepia',         name: 'Papirüs Sepya',  cat: 'Açık',  bg: '#f1ebdd', cu: '#824f1a' },
    { id: 'ergo-sage',     name: 'Sage Mist ⇄',    cat: 'Açık',  bg: '#e6ede5', cu: '#2f664d' },
    { id: 'ergo-nordday',  name: 'Nordic Day ⇄',   cat: 'Açık',  bg: '#e7edf4', cu: '#2e6094' },
    { id: 'eink',          name: 'E-Ink Kağıt',    cat: 'Açık',  bg: '#f4f4ee', cu: '#1b4a2c' },
    { id: 'ergo-eink',     name: 'E-Ink Crisp ⇄',  cat: 'Açık',  bg: '#ecece4', cu: '#1a4d30' },
    { id: 'mono-light',    name: 'Mono Light',     cat: 'Açık',  bg: '#ffffff', cu: '#000000' },
  ];

  const WORKSPACES = {
    dev: {
      id: 'dev', icon: '🚀', badge: 'Mühendislik · Ürün', label: 'Yazılım & Ürün', color: '#e0a458',
      desc: 'Mimari karar kayıtları (ADR), API tasarımları ve sürüm kontrol listeleri.'
    },
    research: {
      id: 'research', icon: '🔬', badge: 'Araştırma · İkinci Beyin', label: 'Araştırma & Bilgi', color: '#52b788',
      desc: 'Yerel AI kıyaslamaları, Zihin Ağacı kavramları ve kitap özetleri.'
    },
    personal: {
      id: 'personal', icon: '🧭', badge: 'Planlama · Rutin', label: 'Kişisel & Planlama', color: '#6ea5d1',
      desc: 'Haftalık odak blokları, hızlı fikirler ve okuma listeleri.'
    },
    learn: {
      id: 'learn', icon: '📚', badge: 'Beceri · Derin Öğrenme', label: 'Öğrenme & Beceriler', color: '#9c7ce3',
      desc: 'Rust bellek modeli, sistem tasarımı kavram kartları ve teknik notlar.'
    }
  };

  const NOTES = {
    'mimari': {
      id: 'mimari', title: 'Mimari-Kararlar.md', ws: 'dev', updated: 'Bugün 10:15',
      tags: ['#mimari', '#yerel-oncelikli', '#rust'],
      callout: '💡 Temel İlke: Verilerin tamamı düz Markdown ve yerel SQLite FTS5 dosyasında kalır; bulut AI yalnızca istendiğinde bağlanır.',
      links: ['yerel-ai', 'api-tasarim', 'zihin-agaci'],
      html: `
        <p>Masaüstü çalışma istasyonu <b>yerel-öncelikli (local-first)</b> prensibiyle kurgulandı. Çevrimdışı açılışta sıfır ağ beklentisi ve deterministik performans hedeflenir.</p>
        <h3>Çekirdek Tasarım Kararları</h3>
        <ul>
          <li><b>Native Kabuk:</b> Rust + WebView2 ile <code>&lt; 250 ms</code> açılış ve düşük bellek kullanımı.</li>
          <li><b>Sinaptik Bilgi Grafı:</b> Her <code>[[wikilink]]</code>, başlık ve etiket otomatik düğüm–kenar ilişkisine dönüşür.</li>
          <li><b>İlgili Belgeler:</b> [[yerel-ai|Yerel-AI-Karsilastirma]] · [[api-tasarim|API-Tasarim-Notlari]]</li>
        </ul>
        <h3>Sonraki Adımlar</h3>
        <p>[[zihin-agaci|Zihin-Agaci-Kavramlari]] üzerinden adaptif token kapısını ölçmek ve [[surum-liste|Surum-Kontrol-Listesi]] maddelerini tamamlamak.</p>
      `,
      scratch: 'Canlı deneme: Buraya kendi notunu yazıp başka sekmelere geçebilirsin; oturum boyunca korunur.'
    },
    'api-tasarim': {
      id: 'api-tasarim', title: 'API-Tasarim-Notlari.md', ws: 'dev', updated: 'Dün 18:40',
      tags: ['#api', '#sse', '#performans'],
      callout: '⚡ Yerel 127.0.0.1 sunucusu üzerinden SSE akışı ile AI yanıtları milisaniye gecikmeyle akar.',
      links: ['mimari', 'surum-liste'],
      html: `
        <p>İstemci ile yerel motor arasındaki tüm uçlar sade, öngörülebilir JSON sözleşmeleri kullanır.</p>
        <h3>Tasarım Kuralları</h3>
        <ul>
          <li>Tüm istekler yalnızca <code>127.0.0.1</code> yerel arayüzünde dinlenir.</li>
          <li>Uzun AI yanıtları parça parça (streaming) işlenir; kullanıcı istediği anda durdurabilir.</li>
        </ul>
        <p>Bağlantılar: [[mimari|Mimari-Kararlar]] · [[surum-liste|Surum-Kontrol-Listesi]]</p>
      `,
      scratch: ''
    },
    'surum-liste': {
      id: 'surum-liste', title: 'Surum-Kontrol-Listesi.md', ws: 'dev', updated: '2 gün önce',
      tags: ['#release', '#qa'],
      callout: '✅ Her kararlı sürüm öncesi 17 tema, sekme kalıcılığı ve gizlilik filtresi doğrulanır.',
      links: ['mimari', 'api-tasarim'],
      html: `
        <ul>
          <li>✅ 17 birleşik tema (Koyu, Açık, E-Ink, Monokrom) kontrast doğrulaması</li>
          <li>✅ Sol/sağ panel genişliği ve sekme grubu kaydı</li>
          <li>✅ Kişisel <code>notes/</code> ve <code>.db</code> dosyalarının depodan dışlanması</li>
        </ul>
        <p>Referans: [[mimari|Mimari-Kararlar]]</p>
      `,
      scratch: ''
    },
    'yerel-ai': {
      id: 'yerel-ai', title: 'Yerel-AI-Karsilastirma.md', ws: 'research', updated: 'Bugün 09:20',
      tags: ['#ai', '#ollama', '#hibrit'],
      callout: '🔬 Hibrit model: Günlük bilgi erişimi yerel FTS5 grafında, karmaşık akıl yürütme seçilen modelde çalışır.',
      links: ['zihin-agaci', 'mimari'],
      html: `
        <p>Bulut CLI modelleri ile yerel <code>Ollama</code> modelleri arasındaki hız, gizlilik ve bağlam dengesi:</p>
        <ul>
          <li><b>Bulut CLI (agy):</b> Derin kod analizi ve çok dosyalı sentezlerde yüksek doğruluk.</li>
          <li><b>Yerel Ollama:</b> %100 çevrimdışı, sıfır veri aktarımı, anlık taslak ve özetleme.</li>
          <li><b>Adaptif Bağlam:</b> [[zihin-agaci|Zihin-Agaci-Kavramlari]] sayesinde yalnızca en alakalı düğümler gönderilir.</li>
        </ul>
        <p>İlgili: [[mimari|Mimari-Kararlar]] · [[kitap-ozet|Kitap-Ozeti-Odak]]</p>
      `,
      scratch: ''
    },
    'zihin-agaci': {
      id: 'zihin-agaci', title: 'Zihin-Agaci-Kavramlari.md', ws: 'research', updated: 'Dün 16:05',
      tags: ['#ikinci-beyin', '#graf', '#fts5'],
      callout: '🧠 Adaptif kapı ilgisiz bağlamları eleyerek her soruda ~%74 daha az hafıza tokenı harcar.',
      links: ['yerel-ai', 'mimari'],
      html: `
        <p>Notlarındaki <code>[[wikilink]]</code> bağlantıları ve başlıklar taranarak yerel bir bilgi grafı kurulur.</p>
        <ul>
          <li>İlgisiz bir hafıza çipini <code>×</code> ile kapattığında sistem bunu kara listeye alır ve ağırlıkları günceller.</li>
          <li>Tek tıkla <code>🧠</code> kapatılarak <b>0 hafıza tokenı</b> ile saf sohbet yapılabilir.</li>
        </ul>
        <p>Bağlı notlar: [[yerel-ai|Yerel-AI-Karsilastirma]] · [[mimari|Mimari-Kararlar]]</p>
      `,
      scratch: ''
    },
    'kitap-ozet': {
      id: 'kitap-ozet', title: 'Kitap-Ozeti-Odak.md', ws: 'research', updated: '3 gün önce',
      tags: ['#okuma', '#derin-calisma'],
      callout: '📖 Pencere ve uygulama karmaşasını azaltmak, bağlam değiştirme maliyetini doğrudan düşürür.',
      links: ['haftalik-plan'],
      html: `
        <ul>
          <li>Her kesinti ortalama 15–20 dakikalık odak kaybı üretir.</li>
          <li>Not, takvim, kaynak ve AI asistanının tek çalışma alanında birleşmesi zihinsel sürtünmeyi azaltır.</li>
        </ul>
        <p>Plan bağlantısı: [[haftalik-plan|Haftalik-Odak-Plani]]</p>
      `,
      scratch: ''
    },
    'haftalik-plan': {
      id: 'haftalik-plan', title: 'Haftalik-Odak-Plani.md', ws: 'personal', updated: 'Bugün 08:30',
      tags: ['#planlama', '#odak'],
      callout: '🧭 Kural: Her gün en fazla 2 derin çalışma bloğu + 1 ekransız dinlenme rutini.',
      links: ['hizli-fikirler', 'kitap-ozet'],
      html: `
        <ul>
          <li><b>Öncelik 1:</b> [[mimari|Mimari-Kararlar]] belgesindeki açık soruları kapat.</li>
          <li><b>Öncelik 2:</b> [[yerel-ai|Yerel-AI-Karsilastirma]] özet tablosunu tamamla.</li>
          <li><b>Öncelik 3:</b> Akşam 40 dk yürüyüş + kitap okuma.</li>
        </ul>
        <p>İlgili: [[hizli-fikirler|Hizli-Fikirler]] · [[kitap-ozet|Kitap-Ozeti-Odak]]</p>
      `,
      scratch: ''
    },
    'hizli-fikirler': {
      id: 'hizli-fikirler', title: 'Hizli-Fikirler.md', ws: 'personal', updated: 'Dün 21:10',
      tags: ['#fikirler', '#gelen-kutusu'],
      callout: '✨ Aklına gelen ham fikirleri önce buraya at, haftalık değerlendirmede ilgili kasaya taşı.',
      links: ['haftalik-plan'],
      html: `
        <ul>
          <li>Hafta sonu doğa yürüyüşü + fotoğraf rotası</li>
          <li>Okuma listesine sistem düşüncesi üzerine 2 yeni kitap ekle</li>
          <li>Aylık abonelikleri gözden geçir</li>
        </ul>
      `,
      scratch: ''
    },
    'rust-ozet': {
      id: 'rust-ozet', title: 'Rust-Ownership-Ozeti.md', ws: 'learn', updated: '2 gün önce',
      tags: ['#rust', '#bellek'],
      callout: '🦀 Derleme zamanında bellek güvenliği: Çöp toplayıcı (GC) olmadan sıfır maliyetli sahiplik.',
      links: ['sistem-kartlar', 'mimari'],
      html: `
        <ul>
          <li>Her değerin tek bir <b>sahibi (owner)</b> vardır.</li>
          <li>Aynı anda ya birden fazla <code>&amp;T</code> ya da tek bir <code>&amp;mut T</code> referans bulunabilir.</li>
        </ul>
        <p>Pratik kartlar: [[sistem-kartlar|Sistem-Tasarimi-Kartlari]]</p>
      `,
      scratch: ''
    },
    'sistem-kartlar': {
      id: 'sistem-kartlar', title: 'Sistem-Tasarimi-Kartlari.md', ws: 'learn', updated: '4 gün önce',
      tags: ['#sistem-tasarimi', '#kartlar'],
      callout: '📐 CAP Teoremi, önbellekleme ve kuyruk mimarileri için hızlı tekrar notları.',
      links: ['rust-ozet', 'api-tasarim'],
      html: `
        <ul>
          <li><b>CAP Teoremi:</b> Ağ bölünmesi (P) anında Tutarlılık (C) ile Erişilebilirlik (A) arasında seçim yapılır.</li>
          <li><b>Önbellek Geçersiz Kılma:</b> Write-through vs TTL tabanlı dengeleme.</li>
        </ul>
        <p>Ayrıca bkz: [[api-tasarim|API-Tasarim-Notlari]]</p>
      `,
      scratch: ''
    }
  };

  const AI_SESSIONS = [
    { id: 's1', title: 'Mimari & Yerel AI Analizi', meta: '2 mesaj · Bugün' },
    { id: 's2', title: 'Haftalık Odak Önceliklendirme', meta: '4 mesaj · Dün' },
    { id: 's3', title: 'Rust Ownership Hızlı Tekrar', meta: '3 mesaj · 2 gün önce' },
  ];

  const STUDY_SOURCES = [
    { id: 'src1', title: 'Local-First Software (Makale Özeti)', checked: true },
    { id: 'src2', title: 'Designing Data-Intensive Apps — Böl. 5', checked: true },
    { id: 'src3', title: 'Zihin Ağacı & FTS5 İndeksleme Notu', checked: true },
    { id: 'src4', title: 'Rust Ownership & Borrowing Özeti', checked: false },
  ];

  const STUDIO_TILES = [
    { id: 'sum',   icon: '📝', label: 'Özet Çıkar',      out: 'Seçili kaynakların ortak özeti: Yerel-öncelikli mimari, veriyi cihazda tutarak gecikmeyi sıfırlar ve Zihin Ağacı grafıyla token maliyetini düşürür.' },
    { id: 'guide', icon: '📘', label: 'Çalışma Rehberi', out: '3 Adımlı Rehber: 1) Local-First prensipleri, 2) SQLite FTS5 + Wikilink indeksleme, 3) Hibrit bulut/Ollama yönlendirme.' },
    { id: 'cards', icon: '🗂', label: 'Kavram Kartları', out: 'Soru: CAP Teoremi ağ bölünmesinde hangi ikili arasında seçim yaptırır? → Yanıt: Tutarlılık (C) vs Erişilebilirlik (A).' },
    { id: 'quiz',  icon: '✅', label: 'Mini Test',       out: 'Soru 1: Adaptif hafıza kapısı neden tüm notları göndermez? (A) Token tasarrufu & yüksek isabet ✓' },
    { id: 'map',   icon: '🧠', label: 'Zihin Haritası',  out: 'Merkez: AgyDesk → [AgyNote, AgyStudy, AgyCal, AgyAI] → Yerel SQLite FTS5 Grafı.' },
    { id: 'brief', icon: '⚡', label: 'Kısa Notlar',     out: '• 0 bulut zorunluluğu • <250 ms açılış • 17 birleşik tema • Tek tıkla Ollama geçişi.' }
  ];

  const DEFAULT_EVENTS = [
    { id: 1, day: 2, hour: 9,  time: '09:00–10:30', title: 'Derin Çalışma: Mimari Tasarım', tone: '', done: true },
    { id: 2, day: 2, hour: 11, time: '11:00–12:00', title: 'API İnceleme & Dokümantasyon', tone: 'blue', done: false },
    { id: 3, day: 2, hour: 14, time: '14:00–15:30', title: 'Makale & Literatür Okuması', tone: 'blue', done: false },
    { id: 4, day: 2, hour: 17, time: '17:30–18:15', title: 'Yürüyüş & Ekransız Mola', tone: 'ok', done: false },
    { id: 5, day: 0, hour: 9,  time: '09:30–11:00', title: 'Haftalık Planlama & Öncelikler', tone: '', done: true },
    { id: 6, day: 1, hour: 10, time: '10:00–11:30', title: 'Yerel AI Benchmark Testleri', tone: 'blue', done: true },
    { id: 7, day: 3, hour: 14, time: '14:00–15:00', title: 'Tasarım & Tema Kontrast Kontrolü', tone: '', done: false },
    { id: 8, day: 4, hour: 10, time: '10:30–12:00', title: 'Sürüm Kontrol & Kapanış', tone: 'ok', done: false },
  ];

  const RADAR_ITEMS = [
    { title: 'v2.1 Sürüm Teslimi', days: 2, date: '10 Ara', pct: 86 },
    { title: 'Mimari Tasarım Sunumu', days: 5, date: '13 Ara', pct: 64 },
    { title: 'Aylık Bilgi Grafı Bakımı', days: 9, date: '17 Ara', pct: 36 },
  ];

  const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum'];

  const state = {
    theme: 'obsidian',
    scale: 1,
    workspace: 'all',
    mode: 'home', // home | write | study | plan | ai | quad
    leftOpen: true,
    rightOpen: true,
    zen: false,
    rightTab: 'ai',
    calView: 'day', // day | week | month | agenda
    noteLocked: false,
    memEnabled: true,
    permMode: 'Akıllı',
    homeQuery: '',
    activeSessionId: 's1',
    tabs: [
      { id: 't-home',   type: 'home',  title: 'Çalışma Alanları', ws: 'all' },
      { id: 't-mimari', type: 'note',  noteId: 'mimari', title: 'Mimari-Kararlar.md', ws: 'dev' },
      { id: 't-study',  type: 'study', title: 'AgyStudy · Sohbet', ws: 'research' },
      { id: 't-cal',    type: 'plan',  title: 'AgyCal · Odak', ws: 'personal' },
      { id: 't-ai',     type: 'ai',    title: 'AgyAI · Analiz', ws: 'all' },
    ],
    activeTabId: 't-home',
    collapsedGroups: {},
    pomoTotal: 25 * 60,
    pomoSec: 25 * 60,
    pomoMode: '25 dk Odak',
    pomoRunning: false,
    pomoTimer: null,
    events: DEFAULT_EVENTS.map(e => ({ ...e })),
    sources: STUDY_SOURCES.map(s => ({ ...s })),
    studioNotes: [
      { title: '📝 Özet · Local-First & Zihin Ağacı', body: 'Seçili 3 kaynaktan üretildi: Veriler düz Markdown + SQLite FTS5 ile yerel kalır; adaptif kapı token yükünü ~%74 düşürür.' }
    ],
    studyMessages: [
      {
        role: 'bot',
        html: `<p>Sol panelde işaretli <b>3 kaynak</b> içeriğine bağlıyım. Kaynaklardan özet, karşılaştırma veya derin analiz isteyebilir; sağdaki <b>✦ Studio</b> panelinden tek tıkla rehber veya kavram kartı üretebilirsin.</p>`
      }
    ],
    messages: [
      {
        role: 'user',
        text: 'Notlarımdaki yerel-öncelikli mimari kararlarla hibrit AI yaklaşımını karşılaştırıp özetler misin?'
      },
      {
        role: 'bot',
        html: `
          <p>İlgili 3 düğüm yerel <b>Zihin Ağacı</b> grafından çekilerek sentezlendi:</p>
          <h4>1. Yerel-Öncelikli Veri Mülkiyeti</h4>
          <ul>
            <li>Notlar düz <code>.md</code> dosyalarında, arama ve graf ilişkileri yerel <code>SQLite FTS5</code> veritabanında saklanır.</li>
            <li>İnternet yokken bile tam hızda arama, düzenleme ve graf gezintisi yapılır.</li>
          </ul>
          <h4>2. Hibrit AI &amp; Adaptif Token Kapısı</h4>
          <ul>
            <li><b>Bulut CLI (<code>agy</code>):</b> Karmaşık mimari analiz ve çok dosyalı sentezlerde devreye girer.</li>
            <li><b>Yerel Ollama:</b> %100 çevrimdışı taslak ve özetleme sağlar; tek tıkla geçiş yapılabilir.</li>
          </ul>
        `,
        chips: ['Mimari-Kararlar', 'Yerel-AI-Karsilastirma', 'Zihin-Agaci-Kavramlari'],
        tokens: '🧠 ~135 tok · 4 ms'
      }
    ]
  };

  const urlTheme = new URLSearchParams(location.search).get('theme');
  if (urlTheme && THEMES.some(t => t.id === urlTheme)) state.theme = urlTheme;

  const $ = id => document.getElementById(id);

  function applyTheme(id) {
    const t = THEMES.find(x => x.id === id) || THEMES[0];
    state.theme = t.id;
    document.body.setAttribute('data-theme', t.id);
    $('themePill').innerHTML = `<span class="swatch"></span><span>${t.name}</span>`;
    renderThemePop();
  }

  function applyScale(val) {
    state.scale = val;
    document.documentElement.style.setProperty('--scale', String(val));
    renderFontPop();
  }

  function syncLayout() {
    const app = $('app');
    app.classList.toggle('no-left', !state.leftOpen);
    app.classList.toggle('no-right', !state.rightOpen);
    app.classList.toggle('zen', state.zen);
    $('leftTog').classList.toggle('on', state.leftOpen);
    $('rightTog').classList.toggle('on', state.rightOpen);
    $('zenBtn').classList.toggle('on', state.zen);
    $('zenExitBtn').hidden = !state.zen;
    $('quadPill').classList.toggle('on', state.mode === 'quad');
    $('logoBtn').classList.toggle('on', state.mode === 'home');
    $('homeTopBtn').classList.toggle('on', state.mode === 'home');

    document.querySelectorAll('.rail .rbtn[data-mode]').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.mode === state.mode);
    });
  }

  function getActiveTab() {
    return state.tabs.find(t => t.id === state.activeTabId) || state.tabs[0];
  }

  function openNoteTab(noteId) {
    const note = NOTES[noteId];
    if (!note) return;
    const existing = state.tabs.find(t => t.type === 'note' && t.noteId === noteId);
    if (existing) state.activeTabId = existing.id;
    else {
      const id = 't-' + noteId;
      state.tabs.push({ id, type: 'note', noteId, title: note.title, ws: note.ws });
      state.activeTabId = id;
    }
    state.mode = 'write';
    renderAll();
  }

  function openModeTab(mode) {
    if (mode === 'quad') {
      state.mode = state.mode === 'quad' ? 'home' : 'quad';
      renderAll();
      return;
    }
    if (mode === 'write') {
      const nt = state.tabs.find(t => t.type === 'note');
      if (nt) state.activeTabId = nt.id;
      else openNoteTab('mimari');
      state.mode = 'write';
      renderAll();
      return;
    }
    const labels = { home: 'Çalışma Alanları', study: 'AgyStudy · Sohbet', plan: 'AgyCal · Odak', ai: 'AgyAI · Analiz' };
    const existing = state.tabs.find(t => t.type === mode);
    if (existing) state.activeTabId = existing.id;
    else {
      const id = 't-' + mode;
      state.tabs.push({ id, type: mode, title: labels[mode], ws: 'all' });
      state.activeTabId = id;
    }
    state.mode = mode;
    if (mode === 'study') state.rightTab = 'studio';
    renderAll();
  }

  function closeTab(id, ev) {
    ev.stopPropagation();
    if (state.tabs.length <= 1) return;
    const idx = state.tabs.findIndex(t => t.id === id);
    state.tabs.splice(idx, 1);
    if (state.activeTabId === id) {
      const next = state.tabs[Math.max(0, idx - 1)];
      state.activeTabId = next.id;
      state.mode = next.type === 'note' ? 'write' : next.type;
    }
    renderAll();
  }

  function renderTabs() {
    const icons = { home: '⊞', note: '✎', study: '📖', plan: '📅', ai: '◆' };
    const el = $('tabs');
    el.innerHTML = state.tabs.map(t => {
      const on = state.mode !== 'quad' && t.id === state.activeTabId ? 'on' : '';
      const dotCol = t.ws && WORKSPACES[t.ws] ? WORKSPACES[t.ws].color : 'var(--cu)';
      return `
        <div class="tab ${on}" role="tab" data-tab-id="${t.id}" title="${t.title}">
          <span class="tab-ic">${icons[t.type] || '📄'}</span>
          <span class="tab-lbl">${t.title}</span>
          <span class="tab-dot" style="background:${dotCol}"></span>
          <button type="button" class="tab-x" data-close-id="${t.id}" aria-label="Sekmeyi kapat">✕</button>
        </div>
      `;
    }).join('');

    el.querySelectorAll('.tab').forEach(node => {
      node.addEventListener('click', () => {
        const tab = state.tabs.find(t => t.id === node.dataset.tabId);
        if (!tab) return;
        state.activeTabId = tab.id;
        state.mode = tab.type === 'note' ? 'write' : tab.type;
        renderAll();
      });
    });
    el.querySelectorAll('.tab-x').forEach(btn => {
      btn.addEventListener('click', ev => closeTab(btn.dataset.closeId, ev));
    });
  }

  function renderLeft() {
    const body = $('leftBody');
    const wsKeys = state.workspace === 'all' ? Object.keys(WORKSPACES) : [state.workspace];
    const activeTab = getActiveTab();
    const activeNoteId = activeTab && activeTab.type === 'note' ? activeTab.noteId : null;
    const totalNotes = Object.values(NOTES).filter(n => state.workspace === 'all' || n.ws === state.workspace).length;

    $('kasaLbl').textContent = state.workspace === 'all' ? 'Tüm Kasalar' : WORKSPACES[state.workspace].label;
    $('kasaCnt').textContent = String(totalNotes);
    $('stWorkspace').textContent = `Alan: ${state.workspace === 'all' ? 'Tüm Alanlar' : WORKSPACES[state.workspace].label} (${totalNotes} not)`;

    let html = '';

    // AgyAI modunda gerçek v2.x'teki gibi üstte AI Oturumları
    if (state.mode === 'ai') {
      html += `
        <div class="left-sec-hd"><span>AI Oturumları</span><span>${AI_SESSIONS.length}</span></div>
        <button type="button" class="newses" id="newSessBtn">＋ Yeni Sohbet</button>
        <input type="text" class="ai-search" placeholder="Sohbetlerde ara…" aria-label="Sohbetlerde ara">
        ${AI_SESSIONS.map(s => `
          <button type="button" class="sess-item ${s.id === state.activeSessionId ? 'on' : ''}" data-sess="${s.id}">
            <b>${s.title}</b>
            <small>${s.meta}</small>
          </button>
        `).join('')}
        <div class="left-sec-hd" style="margin-top:8px;border-top:1px solid var(--line);padding-top:10px"><span>AgyDesk Notları</span></div>
      `;
    }

    // AgyStudy modunda gerçek v2.x'teki gibi Kaynaklar (checkbox)
    if (state.mode === 'study') {
      const activeSrc = state.sources.filter(s => s.checked).length;
      html += `
        <div class="left-sec-hd"><span>Kaynaklar (${activeSrc}/${state.sources.length})</span></div>
        ${state.sources.map(s => `
          <label class="src-check">
            <input type="checkbox" data-src-id="${s.id}" ${s.checked ? 'checked' : ''}>
            <span>${s.title}</span>
          </label>
        `).join('')}
        <div class="left-sec-hd" style="margin-top:8px;border-top:1px solid var(--line);padding-top:10px"><span>Kasa Notları</span></div>
      `;
    }

    // AgyCal modunda gerçek v2.x'teki gibi Mini Takvim + Yaklaşan Hedef Radarı
    if (state.mode === 'plan') {
      const miniDays = Array.from({ length: 31 }, (_, i) => i + 1);
      const busy = new Set([7, 8, 9, 10, 11, 13, 17]);
      html += `
        <div class="gmini">
          <div class="gmini-hd"><span>Aralık 2026</span><span>◀ ▶</span></div>
          <div class="gmini-grid">
            ${['P','S','Ç','P','C','C','P'].map(d => `<div class="gmini-dh">${d}</div>`).join('')}
            <div class="gmini-d"></div>
            ${miniDays.map(d => `<div class="gmini-d ${d === 9 ? 'today' : busy.has(d) ? 'has' : ''}">${d}</div>`).join('')}
          </div>
        </div>
        <div class="left-sec-hd"><span>YAKLAŞAN RADAR</span><span>${RADAR_ITEMS.length}</span></div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px">
          ${RADAR_ITEMS.map(r => `
            <div class="gcal-cd">
              <div class="gcal-cd-top"><span>🎯 ${r.title}</span><span class="gcal-cd-badge">${r.days} gün</span></div>
              <div class="gcal-cd-bar"><i style="width:${r.pct}%"></i></div>
            </div>
          `).join('')}
        </div>
        <div class="left-sec-hd" style="border-top:1px solid var(--line);padding-top:8px"><span>İlgili Notlar</span></div>
      `;
    }

    html += wsKeys.map(wsId => {
      const ws = WORKSPACES[wsId];
      const notes = Object.values(NOTES).filter(n => n.ws === wsId);
      const collapsed = !!state.collapsedGroups[wsId];
      return `
        <div class="tree-grp">
          <div class="tree-hd" data-grp="${wsId}">
            <span class="chev">${collapsed ? '▸' : '▾'}</span>
            <span>${ws.icon} ${ws.label} (${notes.length})</span>
          </div>
          ${collapsed ? '' : `<div class="tree-items">
            ${notes.map(n => `
              <button type="button" class="tree-item ${n.id === activeNoteId && state.mode === 'write' ? 'on' : ''}" data-note="${n.id}">
                <span>📄</span>
                <span class="tree-name">${n.title}</span>
              </button>
            `).join('')}
          </div>`}
        </div>
      `;
    }).join('');

    body.innerHTML = html;

    body.querySelectorAll('.tree-hd[data-grp]').forEach(h => {
      h.addEventListener('click', () => {
        const g = h.dataset.grp;
        state.collapsedGroups[g] = !state.collapsedGroups[g];
        renderLeft();
      });
    });
    body.querySelectorAll('.tree-item[data-note]').forEach(b => {
      b.addEventListener('click', () => openNoteTab(b.dataset.note));
    });
    body.querySelectorAll('[data-sess]').forEach(b => {
      b.addEventListener('click', () => { state.activeSessionId = b.dataset.sess; renderLeft(); });
    });
    body.querySelectorAll('[data-src-id]').forEach(cb => {
      cb.addEventListener('change', () => {
        const src = state.sources.find(x => x.id === cb.dataset.srcId);
        if (src) src.checked = cb.checked;
        renderLeft();
        renderMain();
      });
    });
    const newSess = $('newSessBtn');
    if (newSess) {
      newSess.addEventListener('click', () => {
        state.messages = [{
          role: 'bot',
          html: '<p>Yeni demo sohbeti başlatıldı. Aşağıdaki önerilerden birine tıklayabilir veya kendi sorunu yazabilirsin.</p>',
          chips: ['Zihin-Agaci-Kavramlari'],
          tokens: '🧠 0 tok · hazır'
        }];
        renderMain();
      });
    }
  }

  function renderHomeView() {
    const q = state.homeQuery.trim().toLowerCase();
    const list = Object.values(WORKSPACES).filter(ws => {
      if (!q) return true;
      const notes = Object.values(NOTES).filter(n => n.ws === ws.id);
      return ws.label.toLowerCase().includes(q) || ws.desc.toLowerCase().includes(q) || notes.some(n => n.title.toLowerCase().includes(q));
    });

    return `
      <section class="home-wrap">
        <h1 class="home-title"><span class="ic">❖</span> Çalışma Alanları</h1>
        <p class="home-sub">Projelerini, araştırmalarını, planlarını ve öğrenme notlarını tek bir yerel çalışma istasyonunda düzenli tut · <b>4 alan, 10 not, 4 kaynak.</b></p>

        <div class="home-bar">
          <input id="homeSearchIn" class="home-search" type="text" value="${state.homeQuery}" placeholder="Alan, kasa veya not ara…">
          <button type="button" class="hb pri" id="homeQuadBtn">⊞ 4 Pencereyi Aç</button>
          <button type="button" class="hb" id="homeAiBtn">◆ AgyAI İstasyonu</button>
          <button type="button" class="hb" id="homeThemeBtn">🎨 17 Temayı Dene</button>
        </div>

        <div class="home-sec">
          <span>📁 Çalışma Alanların (${list.length})</span>
          <span>Bir nota veya alana tıkla → sekmede aç</span>
        </div>

        <div class="ws-grid">
          ${list.map(ws => {
            const notes = Object.values(NOTES).filter(n => n.ws === ws.id);
            return `
              <div class="ws-card" style="--ws-col:${ws.color}" data-enter-ws="${ws.id}">
                <div class="ws-top">
                  <div class="ws-ic">${ws.icon}</div>
                  <div>
                    <span class="ws-badge">${ws.badge}</span>
                    <h3>${ws.label}</h3>
                  </div>
                </div>
                <p class="ws-desc">${ws.desc}</p>
                <div class="ws-chips">
                  ${notes.map(n => `<button type="button" class="ws-chip" data-open-note="${n.id}">📄 ${n.title.replace('.md', '')}</button>`).join('')}
                </div>
                <div class="ws-foot">
                  <span>${notes.length} not · yerel kasa</span>
                  <b>Alana Gir →</b>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  function formatWikiLinks(html) {
    return html.replace(/\[\[([a-z0-9-]+)\|([^\]]+)\]\]/g, (_, id, label) =>
      `<button type="button" class="wikilink" data-wiki="${id}">[[${label}]]</button>`
    );
  }

  function renderNoteView(noteId) {
    const note = NOTES[noteId] || NOTES['mimari'];
    const ws = WORKSPACES[note.ws];
    return `
      <div class="note-shell">
        <article class="note-wrap">
          <div class="note-crumb">
            <span>${ws.icon} ${ws.label} / <b>${note.title}</b></span>
            <button type="button" class="hb" id="noteLockBtn">${state.noteLocked ? '🔒 Salt Okunur' : '🔓 Düzenlenebilir'}</button>
          </div>
          <div class="note-meta">
            <span class="pill accent">${ws.badge}</span>
            ${note.tags.map(t => `<span class="pill">${t}</span>`).join('')}
            <span class="pill">${note.updated}</span>
          </div>
          <h1 class="note-title">${note.title.replace('.md', '')}</h1>
          <div class="note-callout">${note.callout}</div>
          <div class="note-body">${formatWikiLinks(note.html)}</div>
          <div class="scratch">
            <label for="scratchIn">Canlı Not Alanı (${state.noteLocked ? 'kilitli' : 'düzenlenebilir'}):</label>
            <textarea id="scratchIn" ${state.noteLocked ? 'readonly' : ''} placeholder="Buraya bir fikir yazıp başka sekmeye geçebilirsin…">${note.scratch || ''}</textarea>
          </div>
        </article>
        <div class="minimap" aria-hidden="true">
          <i class="h"></i><i style="width:16px"></i><i style="width:20px"></i><i style="width:14px"></i>
          <i class="h"></i><i style="width:18px"></i><i style="width:12px"></i><i style="width:20px"></i>
        </div>
      </div>
    `;
  }

  function formatTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function renderStudyView() {
    const activeSrc = state.sources.filter(s => s.checked);
    return `
      <section class="ai-shell">
        <div class="ai-head">
          <b>Sohbet</b>
          <span class="pill accent">📚 ${activeSrc.length} kaynak bağlı</span>
          <span style="flex:1"></span>
          <button type="button" class="hb" id="studyOpenStudio">✦ Studio (${state.studioNotes.length})</button>
          <button type="button" class="hb" id="studyClearBtn">🧹 Temizle</button>
        </div>

        <div class="ai-scroll" id="studyMsgs">
          <div class="ai-inner">
            ${state.studyMessages.map(m => m.role === 'user' ? `
              <div class="ai-msg-user">${m.text}</div>
            ` : `
              <div class="ai-msg-bot">
                ${m.html}
                <div class="meta-bar">
                  <span class="meta-tag hi">AgyStudy Kaynak Sohbeti</span>
                  <span class="meta-tag">${activeSrc.length} kaynak</span>
                  ${activeSrc.map(s => `<span class="meta-tag">${s.title.slice(0, 26)}</span>`).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="gem-foot">
          <div class="gem-wrap">
            <div class="gem-prompts">
              <button type="button" class="prompt-chip" data-sprompt="Seçili kaynakları 3 maddede karşılaştır">Kaynakları karşılaştır</button>
              <button type="button" class="prompt-chip" data-sprompt="Bu kaynaklardan kritik kavramları çıkar">Kritik kavramları çıkar</button>
              <button type="button" class="prompt-chip" data-sprompt="Kısa bir tekrar özeti hazırla">Tekrar özeti hazırla</button>
            </div>
            <form class="gem-box" id="studyForm">
              <span style="color:var(--mut);font-size:16px">＋</span>
              <input id="studyInput" type="text" placeholder="Kaynaklarınıza ve AgyDesk'e sorun…">
              <button type="submit" class="gem-send">Gönder</button>
            </form>
            <div class="gem-hint">Sol paneldeki işaretli kaynaklar bu sohbete ve sağdaki ✦ Studio araçlarına bağlanır</div>
          </div>
        </div>
      </section>
    `;
  }

  function renderCalView() {
    const pct = Math.round((state.pomoSec / Math.max(1, state.pomoTotal)) * 100);
    const todayEvs = state.events.filter(e => e.day === 2);
    const hours = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

    let bodyHtml = '';
    if (state.calView === 'day') {
      bodyHtml = `
        <div class="gday-wrap">
          <div class="gtime-grid">
            ${hours.map(h => {
              const slotEvs = todayEvs.filter(e => e.hour === h);
              return `
                <div class="gtime-row">
                  <div class="gtime-lbl">${String(h).padStart(2, '0')}:00</div>
                  <div class="gtime-slot">
                    ${slotEvs.map(e => `
                      <div class="cal-ev ${e.tone}" style="${e.done ? 'opacity:.55;text-decoration:line-through' : ''}">
                        <small>${e.time}</small>
                        <div>${e.title}</div>
                      </div>
                    `).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          <div class="gday-cockpit">
            <div class="gpomo">
              <div class="gpomo-ring" id="gpomoRing" style="--pp:${pct}">
                <span id="pomoTime">${formatTime(state.pomoSec)}</span>
              </div>
              <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px">
                <div style="font:600 10.5px var(--mono);color:var(--cu)">⏱ POMODORO ODAK SAYACI · ${state.pomoMode}</div>
                <div style="font-size:12.5px;font-weight:600">🎯 Derin Çalışma: Mimari Tasarım</div>
                <div class="btn-row">
                  <button type="button" class="hb pri" id="pomoToggle">${state.pomoRunning ? '⏸ Duraklat' : '▶ Başlat'}</button>
                  <button type="button" class="hb" data-pomo-min="25">25 dk</button>
                  <button type="button" class="hb" data-pomo-min="50">50 dk</button>
                  <button type="button" class="hb" data-pomo-min="5">Mola</button>
                </div>
              </div>
            </div>

            <div class="gcal-sec">
              <div class="gcal-sec-hd"><span>GÜNÜN PLANI (${todayEvs.length})</span><span style="color:var(--cu)">Çarşamba · 9 Ara</span></div>
              ${todayEvs.map(e => `
                <label class="gag-card">
                  <input type="checkbox" data-done-ev="${e.id}" ${e.done ? 'checked' : ''}>
                  <div style="flex:1;min-width:0">
                    <div style="font-weight:600;${e.done ? 'text-decoration:line-through;opacity:.55' : ''}">${e.title}</div>
                    <div style="font:11px var(--mono);color:var(--mut)">${e.time}</div>
                  </div>
                  <span class="pill ${e.done ? '' : 'accent'}">${e.done ? 'Bitti' : 'Planlı'}</span>
                </label>
              `).join('')}
            </div>
          </div>
        </div>
      `;
    } else if (state.calView === 'week') {
      bodyHtml = `
        <div class="cal-grid">
          ${DAYS.map((d, idx) => {
            const evs = state.events.filter(e => e.day === idx);
            return `
              <div class="cal-col">
                <div class="cal-day ${idx === 2 ? 'today' : ''}"><span>${d}</span><span>${idx === 2 ? 'Bugün' : (idx + 7) + ' Ara'}</span></div>
                ${evs.map(e => `<div class="cal-ev ${e.tone}"><small>${e.time}</small><div>${e.title}</div></div>`).join('')}
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (state.calView === 'month') {
      const cells = Array.from({ length: 28 }, (_, i) => i + 1);
      bodyHtml = `
        <div class="gmonth-grid">
          ${cells.map(d => {
            const ev = d === 9 ? 'Mimari Tasarım' : d === 10 ? 'v2.1 Teslim' : d === 13 ? 'Tasarım Sunumu' : d === 17 ? 'Graf Bakımı' : '';
            return `
              <div class="gmcell ${d === 9 ? 'today' : ''}">
                <span class="gmcell-num">${d} Ara</span>
                ${ev ? `<span class="gm-pill">${ev}</span>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else {
      bodyHtml = `
        <div style="max-width:720px;margin:0 auto;display:flex;flex-direction:column;gap:8px">
          ${state.events.map(e => `
            <label class="gag-card">
              <input type="checkbox" data-done-ev="${e.id}" ${e.done ? 'checked' : ''}>
              <div style="flex:1"><b>${e.title}</b><div style="font:11px var(--mono);color:var(--mut)">${DAYS[e.day]} · ${e.time}</div></div>
              <span class="pill">${e.done ? 'Tamamlandı' : 'Planlı'}</span>
            </label>
          `).join('')}
        </div>
      `;
    }

    return `
      <section class="cal-shell">
        <div class="cal-head">
          <button type="button" class="hb" id="calTodayBtn">Bugün</button>
          <h2>9 Aralık 2026 · AgyCal</h2>
          <div class="seg">
            <button type="button" class="${state.calView === 'day' ? 'on' : ''}" data-cal-view="day">Gün</button>
            <button type="button" class="${state.calView === 'week' ? 'on' : ''}" data-cal-view="week">Hafta</button>
            <button type="button" class="${state.calView === 'month' ? 'on' : ''}" data-cal-view="month">Ay</button>
            <button type="button" class="${state.calView === 'agenda' ? 'on' : ''}" data-cal-view="agenda">Ajanda</button>
          </div>
        </div>
        <div class="cal-body">
          ${bodyHtml}
          <form class="cal-add" id="calAddForm">
            <select id="calDaySel">
              ${DAYS.map((d, i) => `<option value="${i}" ${i === 2 ? 'selected' : ''}>${d}</option>`).join('')}
            </select>
            <input id="calTimeIn" type="text" value="16:00–17:00" style="width:104px" aria-label="Saat">
            <input id="calTitleIn" type="text" placeholder="Yeni odak bloğu ekle (ör. Tasarım İnceleme)…" style="flex:1;min-width:200px">
            <button type="submit" class="hb pri">＋ Etkinlik Ekle</button>
          </form>
        </div>
      </section>
    `;
  }

  function renderAiView() {
    const sess = AI_SESSIONS.find(s => s.id === state.activeSessionId) || AI_SESSIONS[0];
    return `
      <section class="ai-shell">
        <div class="ai-head">
          <button type="button" class="hb" id="aiLeftHint">📋 Sohbetler ${AI_SESSIONS.length}</button>
          <span class="ai-head-title">${sess.title}</span>
          <button type="button" class="hb" id="aiNewTopBtn">＋ Yeni</button>
        </div>

        <div class="ai-scroll" id="aiMsgs">
          <div class="ai-inner">
            ${state.messages.map((m, i) => m.role === 'user' ? `
              <div class="ai-msg-user">${m.text}</div>
            ` : `
              <div class="ai-msg-bot">
                ${m.html}
                <div class="meta-bar">
                  <span class="meta-tag hi">Gemini 4 Neon</span>
                  <span class="meta-tag">medium</span>
                  <span class="meta-tag">genel sohbet → ana model</span>
                  <span class="meta-tag">agy CLI</span>
                  <span class="meta-tag hi">${m.tokens || '🧠 ~110 tok · 3 ms'}</span>
                  ${(m.chips || []).map(c => `<span class="meta-tag">${c} <button type="button" data-drop-chip="${i}:${c}" title="Bağlamdan çıkar">×</button></span>`).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="gem-foot">
          <div class="gem-wrap">
            <div class="gem-prompts">
              <button type="button" class="prompt-chip" data-prompt="Haftalık odak planımı önceliklendir">Haftalık planı önceliklendir</button>
              <button type="button" class="prompt-chip" data-prompt="Yerel AI ile bulut AI farkını özetle">Yerel vs Bulut AI</button>
              <button type="button" class="prompt-chip" data-prompt="Rust ownership kuralını tek paragrafta anlat">Rust ownership özeti</button>
            </div>
            <form class="gem-box" id="aiForm">
              <span style="color:var(--mut);font-size:16px">＋</span>
              <input id="aiInput" type="text" placeholder="AgyDesk'e sorun…">
              <select class="gem-sel" id="permSel" title="AI İzin Modu">
                <option value="Onaylı" ${state.permMode === 'Onaylı' ? 'selected' : ''}>Oto · Onaylı</option>
                <option value="Akıllı" ${state.permMode === 'Akıllı' ? 'selected' : ''}>Oto · Akıllı</option>
                <option value="Tam Otomatik" ${state.permMode === 'Tam Otomatik' ? 'selected' : ''}>Oto · Otomatik</option>
              </select>
              <button type="button" class="gem-ic ${state.memEnabled ? 'on' : ''}" id="memTogBtn" title="Zihin Ağacı hafıza bağlamını aç/kapat">🧠</button>
              <button type="submit" class="gem-send">Gönder</button>
            </form>
            <div class="gem-hint">Sadece bağlı çalışma alanı düğümleri aktarılır · Demo yanıtları anlık simüle edilir</div>
          </div>
        </div>
      </section>
    `;
  }

  function renderQuadView() {
    const activeSrc = state.sources.filter(s => s.checked);
    const todayEvs = state.events.filter(e => e.day === 2).slice(0, 3);
    const lastBot = [...state.messages].reverse().find(m => m.role === 'bot');
    const pct = Math.round((state.pomoSec / Math.max(1, state.pomoTotal)) * 100);
    return `
      <section class="quad-grid">
        <div class="qpane">
          <div class="qhead"><span>✎ AgyNote · Mimari-Kararlar.md</span><button type="button" data-focus-mode="write">Büyüt ⤢</button></div>
          <div class="qbody">
            <div class="note-meta"><span class="pill accent">🚀 Yazılım &amp; Ürün</span><span class="pill">#yerel-oncelikli</span></div>
            <div class="note-callout" style="margin:8px 0;padding:8px 10px;font-size:12px">Notlar düz Markdown, indeks SQLite + FTS5 yerel grafında tutulur.</div>
            <p style="margin:4px 0;color:var(--mut)">Bağlantılar: [[Yerel-AI-Karsilastirma]] · [[Zihin-Agaci-Kavramlari]]</p>
          </div>
        </div>

        <div class="qpane">
          <div class="qhead"><span>📖 AgyStudy · Kaynak Sohbeti &amp; Studio</span><button type="button" data-focus-mode="study">Büyüt ⤢</button></div>
          <div class="qbody">
            <div class="note-meta"><span class="pill accent">📚 ${activeSrc.length} kaynak bağlı</span><span class="pill">✦ Studio</span></div>
            <p style="font-family:var(--serif);margin:6px 0">İşaretli kaynaklardan anlık özet, çalışma rehberi, kavram kartı ve zihin haritası üretilir.</p>
            <div class="btn-row">${STUDIO_TILES.slice(0, 3).map(t => `<span class="pill">${t.icon} ${t.label}</span>`).join('')}</div>
          </div>
        </div>

        <div class="qpane">
          <div class="qhead"><span>📅 AgyCal · Günlük Odak &amp; Pomodoro</span><button type="button" data-focus-mode="plan">Büyüt ⤢</button></div>
          <div class="qbody" style="display:flex;gap:10px;align-items:center">
            <div class="gpomo-ring" style="--pp:${pct};width:68px;height:68px"><span style="width:56px;height:56px;font-size:13px">${formatTime(state.pomoSec)}</span></div>
            <div style="flex:1;display:flex;flex-direction:column;gap:5px;min-width:0">
              ${todayEvs.map(e => `<div class="cal-ev ${e.tone}" style="padding:5px 8px"><small>${e.time}</small><div>${e.title}</div></div>`).join('')}
            </div>
          </div>
        </div>

        <div class="qpane">
          <div class="qhead"><span>◆ AgyAI · Zihin Ağacı İstasyonu</span><button type="button" data-focus-mode="ai">Büyüt ⤢</button></div>
          <div class="qbody" style="font-family:var(--serif)">
            ${lastBot ? lastBot.html : ''}
          </div>
        </div>
      </section>
    `;
  }

  function generateMockReply(prompt) {
    const p = prompt.toLowerCase();
    const memOff = !state.memEnabled;
    if (p.includes('plan') || p.includes('hafta')) {
      return {
        html: `<p>Haftalık odak planın için önerilen öncelik sırası:</p><ul><li><b>09:30:</b> <code>Mimari-Kararlar.md</code> taslağını tamamla.</li><li><b>14:00:</b> <code>Yerel-AI-Karsilastirma.md</code> tablosunu güncelle.</li><li><b>17:30:</b> Ekransız yürüyüş ile zihinsel kapanış.</li></ul>`,
        chips: memOff ? [] : ['Haftalik-Odak-Plani', 'Mimari-Kararlar'],
        tokens: memOff ? '🧠 0 tok (hafıza kapalı)' : '🧠 ~112 tok · 3 ms'
      };
    }
    if (p.includes('rust') || p.includes('ownership')) {
      return {
        html: `<p><b>Rust Ownership:</b> Her değerin tek bir sahibi vardır; aynı anda ya birden çok <code>&amp;T</code> ya da tek bir <code>&amp;mut T</code> referans alınabilir. Kapsam bitince bellek GC olmadan deterministik serbest bırakılır.</p>`,
        chips: memOff ? [] : ['Rust-Ownership-Ozeti', 'Sistem-Tasarimi-Kartlari'],
        tokens: memOff ? '🧠 0 tok (hafıza kapalı)' : '🧠 ~94 tok · 2 ms'
      };
    }
    return {
      html: `<p><b>"${prompt}"</b> için yerel Zihin Ağacı tarandı (Demo simülasyonu).</p><p>Gerçek <code>AgyDesk.exe</code> sürümünde bu soru <code>agy CLI</code> veya yerel <code>Ollama</code> modelinle doğrudan yanıtlanır.</p>`,
      chips: memOff ? [] : ['Mimari-Kararlar', 'Zihin-Agaci-Kavramlari'],
      tokens: memOff ? '🧠 0 tok (hafıza kapalı)' : '🧠 ~88 tok · 3 ms'
    };
  }

  function renderMain() {
    const stage = $('mainStage');
    const tab = getActiveTab();

    if (state.mode === 'quad') {
      stage.innerHTML = renderQuadView();
      stage.querySelectorAll('[data-focus-mode]').forEach(btn => btn.addEventListener('click', () => openModeTab(btn.dataset.focusMode)));
      return;
    }

    if (state.mode === 'home') {
      stage.innerHTML = renderHomeView();
      $('homeSearchIn').addEventListener('input', e => {
        state.homeQuery = e.target.value;
        renderMain();
        const inp = $('homeSearchIn');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      });
      $('homeQuadBtn').addEventListener('click', () => openModeTab('quad'));
      $('homeAiBtn').addEventListener('click', () => openModeTab('ai'));
      $('homeThemeBtn').addEventListener('click', ev => togglePop('themePop', ev));
      stage.querySelectorAll('[data-open-note]').forEach(b => {
        b.addEventListener('click', ev => { ev.stopPropagation(); openNoteTab(b.dataset.openNote); });
      });
      stage.querySelectorAll('[data-enter-ws]').forEach(card => {
        card.addEventListener('click', () => {
          state.workspace = card.dataset.enterWs;
          $('spaceSelect').value = state.workspace;
          const firstNote = Object.values(NOTES).find(n => n.ws === state.workspace);
          if (firstNote) openNoteTab(firstNote.id);
        });
      });
      return;
    }

    if (state.mode === 'write') {
      const noteId = tab && tab.noteId ? tab.noteId : 'mimari';
      stage.innerHTML = renderNoteView(noteId);
      stage.querySelectorAll('[data-wiki]').forEach(btn => btn.addEventListener('click', () => openNoteTab(btn.dataset.wiki)));
      $('noteLockBtn').addEventListener('click', () => { state.noteLocked = !state.noteLocked; renderMain(); });
      const scratch = $('scratchIn');
      if (scratch) scratch.addEventListener('input', () => { NOTES[noteId].scratch = scratch.value; });
      return;
    }

    if (state.mode === 'study') {
      stage.innerHTML = renderStudyView();
      $('studyOpenStudio').addEventListener('click', () => { state.rightOpen = true; state.rightTab = 'studio'; syncLayout(); renderRight(); });
      $('studyClearBtn').addEventListener('click', () => {
        state.studyMessages = [{ role: 'bot', html: '<p>Kaynak sohbeti temizlendi. Seçili kaynaklar hakkında yeni bir soru sorabilirsin.</p>' }];
        renderMain();
      });
      const sendStudy = q => {
        const cnt = state.sources.filter(s => s.checked).length;
        state.studyMessages.push({ role: 'user', text: q });
        state.studyMessages.push({
          role: 'bot',
          html: `<p><b>${cnt} seçili kaynak</b> taranarak yanıtlandı:</p><ul><li><b>Temel Bulgu:</b> Yerel-öncelikli depolama ve SQLite FTS5 grafı sayesinde arama milisaniyede tamamlanır.</li><li><b>Uygulama:</b> Sağdaki <b>✦ Studio</b> panelinden bu yanıtı rehbere veya kavram kartına dönüştürebilirsin.</li></ul>`
        });
        renderMain();
      };
      stage.querySelectorAll('[data-sprompt]').forEach(b => b.addEventListener('click', () => sendStudy(b.dataset.sprompt)));
      $('studyForm').addEventListener('submit', ev => {
        ev.preventDefault();
        const text = $('studyInput').value.trim();
        if (!text) return;
        sendStudy(text);
      });
      return;
    }

    if (state.mode === 'plan') {
      stage.innerHTML = renderCalView();
      $('calTodayBtn').addEventListener('click', () => { state.calView = 'day'; renderMain(); });
      stage.querySelectorAll('[data-cal-view]').forEach(b => b.addEventListener('click', () => { state.calView = b.dataset.calView; renderMain(); }));
      const pTog = $('pomoToggle');
      if (pTog) pTog.addEventListener('click', togglePomo);
      stage.querySelectorAll('[data-pomo-min]').forEach(b => {
        b.addEventListener('click', () => {
          stopPomo();
          const mins = Number(b.dataset.pomoMin);
          state.pomoTotal = mins * 60;
          state.pomoSec = mins * 60;
          state.pomoMode = mins === 5 ? '5 dk Mola' : `${mins} dk Odak`;
          renderMain();
        });
      });
      stage.querySelectorAll('[data-done-ev]').forEach(cb => {
        cb.addEventListener('change', () => {
          const evObj = state.events.find(x => x.id === Number(cb.dataset.doneEv));
          if (evObj) evObj.done = cb.checked;
          renderMain();
        });
      });
      $('calAddForm').addEventListener('submit', ev => {
        ev.preventDefault();
        const title = $('calTitleIn').value.trim();
        if (!title) return;
        const timeStr = $('calTimeIn').value.trim() || '16:00–17:00';
        const hour = parseInt(timeStr.slice(0, 2), 10) || 16;
        state.events.push({ id: Date.now(), day: Number($('calDaySel').value), hour, time: timeStr, title, tone: 'blue', done: false });
        renderMain();
      });
      return;
    }

    if (state.mode === 'ai') {
      stage.innerHTML = renderAiView();
      $('aiLeftHint').addEventListener('click', () => { state.leftOpen = true; syncLayout(); });
      $('aiNewTopBtn').addEventListener('click', () => {
        state.messages = [{ role: 'bot', html: '<p>Yeni demo oturumu açıldı. Sorunu aşağıya yazabilirsin.</p>', chips: [], tokens: '🧠 0 tok · hazır' }];
        renderMain();
      });
      $('permSel').addEventListener('change', e => { state.permMode = e.target.value; renderRight(); });
      $('memTogBtn').addEventListener('click', () => { state.memEnabled = !state.memEnabled; renderMain(); });
      stage.querySelectorAll('[data-drop-chip]').forEach(b => {
        b.addEventListener('click', () => {
          const [idxStr, chip] = b.dataset.dropChip.split(':');
          const msg = state.messages[Number(idxStr)];
          if (msg && msg.chips) msg.chips = msg.chips.filter(c => c !== chip);
          renderMain();
        });
      });
      stage.querySelectorAll('[data-prompt]').forEach(b => b.addEventListener('click', () => sendAiMessage(b.dataset.prompt)));
      $('aiForm').addEventListener('submit', ev => {
        ev.preventDefault();
        const text = $('aiInput').value.trim();
        if (!text) return;
        sendAiMessage(text);
      });
      const msgs = $('aiMsgs');
      if (msgs) msgs.scrollTop = msgs.scrollHeight;
    }
  }

  function sendAiMessage(text) {
    state.messages.push({ role: 'user', text });
    state.messages.push({ role: 'bot', ...generateMockReply(text) });
    renderMain();
  }

  function togglePomo() {
    if (state.pomoRunning) { stopPomo(); renderMain(); return; }
    state.pomoRunning = true;
    state.pomoTimer = setInterval(() => {
      if (state.pomoSec > 0) state.pomoSec -= 1;
      else stopPomo();
      const el = $('pomoTime');
      if (el) el.textContent = formatTime(state.pomoSec);
    }, 1000);
    renderMain();
  }

  function stopPomo() {
    state.pomoRunning = false;
    if (state.pomoTimer) { clearInterval(state.pomoTimer); state.pomoTimer = null; }
  }

  function renderRight() {
    document.querySelectorAll('#rtabs .rt').forEach(b => b.classList.toggle('on', b.dataset.rt === state.rightTab));
    const body = $('rbody');
    const tab = getActiveTab();
    const note = tab && tab.noteId ? NOTES[tab.noteId] : NOTES['mimari'];

    if (state.rightTab === 'ai') {
      body.innerHTML = `
        <div class="card">
          <h4>◆ Aktif Bağlam</h4>
          <p>Görünüm: <b>${state.mode === 'quad' ? '4 Pencere (2×2)' : tab.title}</b></p>
        </div>
        <div class="card">
          <h4>Hızlı Eylemler</h4>
          <div class="btn-row" style="margin-top:6px">
            <button type="button" class="hb" id="rActSum">3 Maddede Özetle</button>
            <button type="button" class="hb" id="rActQuad">⊞ 4 Pencere</button>
          </div>
        </div>
        <div class="card">
          <h4>Yerel Motor Durumu</h4>
          <div class="kv"><span>Motor</span><b>Rust + WebView2 (Demo)</b></div>
          <div class="kv"><span>Hafıza Grafı</span><b>10 düğüm · 18 bağ</b></div>
          <div class="kv"><span>İzin Modu</span><b>${state.permMode}</b></div>
        </div>
      `;
      $('rActSum').addEventListener('click', () => { openModeTab('ai'); sendAiMessage(`${note.title} belgesini özetle`); });
      $('rActQuad').addEventListener('click', () => openModeTab('quad'));
      return;
    }

    if (state.rightTab === 'studio') {
      body.innerHTML = `
        <div class="card">
          <h4>✦ Studio · Oluştur</h4>
          <p style="margin-bottom:8px">Seçili kaynaklardan tek tıkla çıktı üret:</p>
          <div class="st-grid">
            ${STUDIO_TILES.map(t => `<button type="button" class="st-tile" data-studio-gen="${t.id}"><span>${t.icon}</span><span>${t.label}</span></button>`).join('')}
          </div>
        </div>
        <div class="card">
          <h4>Studio Notları (${state.studioNotes.length})</h4>
          ${state.studioNotes.map(n => `<div class="st-note"><b>${n.title}</b><p>${n.body}</p></div>`).join('')}
        </div>
      `;
      body.querySelectorAll('[data-studio-gen]').forEach(b => {
        b.addEventListener('click', () => {
          const tile = STUDIO_TILES.find(t => t.id === b.dataset.studioGen);
          if (!tile) return;
          state.studioNotes.unshift({ title: `${tile.icon} ${tile.label}`, body: tile.out });
          renderRight();
        });
      });
      return;
    }

    if (state.rightTab === 'props') {
      body.innerHTML = `
        <div class="card">
          <h4>Belge Özellikleri</h4>
          <div class="kv"><span>Dosya</span><b>${note.title}</b></div>
          <div class="kv"><span>Çalışma Alanı</span><b>${WORKSPACES[note.ws].label}</b></div>
          <div class="kv"><span>Güncelleme</span><b>${note.updated}</b></div>
          <div class="kv"><span>Bağlantı</span><b>${note.links.length} wikilink</b></div>
        </div>
      `;
      return;
    }

    body.innerHTML = `
      <div class="card">
        <h4>🧠 Zihin Ağacı Komşuları</h4>
        <p style="margin-bottom:8px"><b>${note.title}</b> belgesine bağlı düğümler:</p>
        <div class="btn-row">
          ${note.links.map(id => `<button type="button" class="hb" data-graph-note="${id}">↗ ${NOTES[id].title}</button>`).join('')}
        </div>
      </div>
      <div class="card">
        <h4>Adaptif Token Koruması</h4>
        <div class="kv"><span>Durum</span><b>${state.memEnabled ? 'Açık (FTS5 + Graf)' : 'Kapalı (0 tok)'}</b></div>
        <div class="kv"><span>Tasarruf</span><b>~%74 daha az token</b></div>
      </div>
    `;
    body.querySelectorAll('[data-graph-note]').forEach(b => b.addEventListener('click', () => openNoteTab(b.dataset.graphNote)));
  }

  function renderThemePop() {
    const pop = $('themePop');
    const dark = THEMES.filter(t => t.cat === 'Koyu');
    const light = THEMES.filter(t => t.cat === 'Açık');
    const card = t => `
      <button type="button" class="tcard ${state.theme === t.id ? 'on' : ''}" data-set-theme="${t.id}">
        <span class="tdots"><i style="background:${t.bg}"></i><i style="background:${t.cu}"></i></span>
        <span>${t.name}</span>
      </button>
    `;
    pop.innerHTML = `
      <div class="pop-title">Koyu Temalar (${dark.length})</div>
      <div class="theme-grid" style="margin-bottom:10px">${dark.map(card).join('')}</div>
      <div class="pop-title">Açık &amp; E-Ink Temalar (${light.length})</div>
      <div class="theme-grid">${light.map(card).join('')}</div>
    `;
    pop.querySelectorAll('[data-set-theme]').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.setTheme)));
  }

  function renderFontPop() {
    const pop = $('fontPop');
    const scales = [0.9, 1, 1.1, 1.2];
    pop.innerHTML = `
      <div class="pop-title">AgyType · Yazı Ölçeği</div>
      <div class="btn-row">
        ${scales.map(s => `<button type="button" class="hb ${state.scale === s ? 'pri' : ''}" data-scale="${s}">%${Math.round(s * 100)}</button>`).join('')}
      </div>
    `;
    pop.querySelectorAll('[data-scale]').forEach(b => b.addEventListener('click', () => applyScale(Number(b.dataset.scale))));
  }

  function renderNewTabPop() {
    const pop = $('newTabPop');
    pop.innerHTML = `
      <div class="pop-title">Yeni Sekme Aç</div>
      <button type="button" class="nt-item" data-nt-mode="home">⊞ Çalışma Alanları</button>
      <button type="button" class="nt-item" data-nt-note="api-tasarim">🚀 API-Tasarim-Notlari.md</button>
      <button type="button" class="nt-item" data-nt-note="zihin-agaci">🔬 Zihin-Agaci-Kavramlari.md</button>
      <button type="button" class="nt-item" data-nt-note="rust-ozet">📚 Rust-Ownership-Ozeti.md</button>
      <button type="button" class="nt-item" data-nt-mode="study">📖 AgyStudy · Atölye</button>
      <button type="button" class="nt-item" data-nt-mode="plan">📅 AgyCal · Planlayıcı</button>
      <button type="button" class="nt-item" data-nt-mode="ai">◆ AgyAI · İstasyon</button>
    `;
    pop.querySelectorAll('[data-nt-note]').forEach(b => b.addEventListener('click', () => { closeAllPops(); openNoteTab(b.dataset.ntNote); }));
    pop.querySelectorAll('[data-nt-mode]').forEach(b => b.addEventListener('click', () => { closeAllPops(); openModeTab(b.dataset.ntMode); }));
  }

  function closeAllPops() {
    $('themePop').hidden = true;
    $('fontPop').hidden = true;
    $('newTabPop').hidden = true;
  }

  function togglePop(id, ev) {
    ev.stopPropagation();
    const target = $(id);
    const wasHidden = target.hidden;
    closeAllPops();
    target.hidden = !wasHidden;
  }

  function initResizers() {
    const bind = (resEl, cssVar, isRight, defVal) => {
      resEl.addEventListener('dblclick', () => document.documentElement.style.setProperty(cssVar, defVal + 'px'));
      resEl.addEventListener('mousedown', ev => {
        ev.preventDefault();
        const startX = ev.clientX;
        const startW = parseInt(getComputedStyle(document.documentElement).getPropertyValue(cssVar), 10) || defVal;
        const onMove = e => {
          const dx = e.clientX - startX;
          const next = Math.max(190, Math.min(440, isRight ? startW - dx : startW + dx));
          document.documentElement.style.setProperty(cssVar, next + 'px');
        };
        const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    };
    bind($('resLeft'), '--left', false, 256);
    bind($('resRight'), '--right', true, 324);
  }

  function tickClock() {
    $('appClock').textContent = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  }

  function renderAll() {
    syncLayout();
    renderTabs();
    renderLeft();
    renderMain();
    renderRight();
  }

  function bindEvents() {
    document.querySelectorAll('.rail .rbtn[data-mode]').forEach(btn => btn.addEventListener('click', () => openModeTab(btn.dataset.mode)));
    $('logoBtn').addEventListener('click', () => openModeTab('home'));
    $('homeTopBtn').addEventListener('click', () => openModeTab('home'));
    $('homeQuickBtn').addEventListener('click', () => openModeTab('home'));
    $('newNoteQuickBtn').addEventListener('click', () => openNoteTab('hizli-fikirler'));
    $('quadPill').addEventListener('click', () => openModeTab('quad'));
    $('memBtn').addEventListener('click', () => { state.rightOpen = true; state.rightTab = 'graph'; syncLayout(); renderRight(); });
    $('playBtn').addEventListener('click', () => { openModeTab('plan'); togglePomo(); });

    $('leftTog').addEventListener('click', () => { state.leftOpen = !state.leftOpen; syncLayout(); });
    $('rightTog').addEventListener('click', () => { state.rightOpen = !state.rightOpen; syncLayout(); });
    $('zenBtn').addEventListener('click', () => { state.zen = !state.zen; syncLayout(); });
    $('zenExitBtn').addEventListener('click', () => { state.zen = false; syncLayout(); });

    $('navBackBtn').addEventListener('click', () => {
      const i = state.tabs.findIndex(t => t.id === state.activeTabId);
      const prev = state.tabs[(i - 1 + state.tabs.length) % state.tabs.length];
      state.activeTabId = prev.id; state.mode = prev.type === 'note' ? 'write' : prev.type; renderAll();
    });
    $('navFwdBtn').addEventListener('click', () => {
      const i = state.tabs.findIndex(t => t.id === state.activeTabId);
      const next = state.tabs[(i + 1) % state.tabs.length];
      state.activeTabId = next.id; state.mode = next.type === 'note' ? 'write' : next.type; renderAll();
    });

    $('spaceSelect').addEventListener('change', e => { state.workspace = e.target.value; renderLeft(); });
    document.querySelectorAll('#rtabs .rt').forEach(b => b.addEventListener('click', () => { state.rightTab = b.dataset.rt; renderRight(); }));

    $('themeBtn').addEventListener('click', ev => togglePop('themePop', ev));
    $('themePill').addEventListener('click', ev => togglePop('themePop', ev));
    $('uring').addEventListener('click', ev => togglePop('themePop', ev));
    $('fontBtn').addEventListener('click', ev => togglePop('fontPop', ev));
    $('addTabBtn').addEventListener('click', ev => togglePop('newTabPop', ev));

    document.addEventListener('click', ev => { if (!ev.target.closest('.pop')) closeAllPops(); });
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { closeAllPops(); if (state.zen) { state.zen = false; syncLayout(); } }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'b') { ev.preventDefault(); state.leftOpen = !state.leftOpen; syncLayout(); }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'j') { ev.preventDefault(); state.rightOpen = !state.rightOpen; syncLayout(); }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === '.') { ev.preventDefault(); state.zen = !state.zen; syncLayout(); }
    });
  }

  renderThemePop();
  renderFontPop();
  renderNewTabPop();
  applyTheme(state.theme);
  bindEvents();
  initResizers();
  tickClock();
  setInterval(tickClock, 15000);
  renderAll();
})();
