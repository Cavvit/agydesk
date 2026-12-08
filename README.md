# AgyDesk — Yerel-Öncelikli AI Çalışma İstasyonu

[![Live Demo](https://img.shields.io/badge/Canl%C4%B1%20Demo-Taray%C4%B1c%C4%B1da%20Dene-e0a458?style=flat&logo=googlechrome&logoColor=white)](https://cavvit.github.io/agydesk/)
[![Latest Release](https://img.shields.io/github/v/release/Cavvit/agydesk?label=S%C3%BCr%C3%BCm&color=8b5e34)](https://github.com/Cavvit/agydesk/releases/latest)
[![License: MIT](https://img.shields.io/badge/Lisans-MIT-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](https://github.com/Cavvit/agydesk/releases/latest)
[![Engine: Rust + WebView2](https://img.shields.io/badge/Motor-Rust%20%2B%20WebView2-DEA584.svg)](src-rust/)

**AgyDesk**, notlarını, çalışma sekmelerini ve yapay zeka asistanını tek bir hızlı masaüstü uygulamasında (`AgyDesk.exe` — Native Rust + WebView2) birleştiren, verilerini tamamen kendi bilgisayarında tutan modern bir çalışma istasyonudur.

Bulut AI modelleri doğrudan **Antigravity CLI (`agy`)** üzerinden çalışır; harici API anahtarı veya karmaşık yapılandırma gerekmez. İstersen yerel **Ollama** modelleriyle çevrimdışı da kullanabilirsin.

---

## 🚀 Tarayıcıda Canlı Demo (Kurulumsuz)

Uygulamayı indirmeden önce **sekme geçişlerini**, **sağ/sol panelleri (`Ctrl+B` / `Ctrl+J`)**, **AgyNote · AgyStudy · AgyCal · AgyAI** görünümlerini, **⊞ 4 Pencere (2×2)** modunu, **4 evrensel çalışma alanını** (*Yazılım & Ürün, Araştırma & Bilgi, Kişisel & Planlama, Öğrenme*) ve **17 gerçek AgyDesk temasını** doğrudan tarayıcında deneyebilirsin:

<p align="center">
  <a href="https://cavvit.github.io/agydesk/" target="_blank">
    <img src="docs/demo-preview.svg" alt="AgyDesk Canlı Demo — Tıkla ve Tarayıcıda Dene" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://cavvit.github.io/agydesk/"><strong>▶ Canlı Etkileşimli Demoyu Aç (cavvit.github.io/agydesk)</strong></a>
</p>

---

## Ekran Görüntüleri (Farklı Temalar)

**Çalışma Alanları & Kasalar** *(Papirüs Sepya Teması)*
![AgyDesk Çalışma Alanları — Papirüs Sepya](docs/screenshots/workspace.png)

**Tam Ekran AI İstasyonu & Not Ağacı** *(Obsidian Teması)*
![AgyDesk AI İstasyonu — Obsidian](docs/screenshots/ai-workstation.png)

**AgyNote & Zihin Ağacı Bağlantıları** *(Forest Teması)*
![AgyDesk AgyNote & Zihin Ağacı — Forest](docs/screenshots/note-editor.png)

**4 Pencere (AgyNote · AgyStudy · AgyCal · AgyAI)** *(Tokyo Night Teması)*
![AgyDesk 4 Pencere Görünümü — Tokyo Night](docs/screenshots/quad-view.png)

**İlk Açılışta Tek Seferlik Kurulum Sihirbazı**
![AgyDesk İlk Kurulum Sihirbazı](docs/screenshots/setup-wizard.png)

---

## 3 Adımda Kolay Kurulum (Terminal Gerektirmez)

### 1. İndir ve Klasöre Çıkar
1. [**Son Sürümü İndir (GitHub Releases)**](https://github.com/Cavvit/agydesk/releases/latest) sayfasına git.
2. En güncel `AgyDesk-vX.Y.Z-win64.zip` dosyasını indir ve bilgisayarında istediğin bir klasöre (ör. `C:\AgyDesk`) çıkar.

> **Not:** Windows SmartScreen ilk açılışta bilinmeyen yayıncı uyarısı gösterirse **Ek bilgi → Yine de çalıştır** seçeneğini kullanabilirsin.

### 2. `AgyDesk.exe` Dosyasına Çift Tıkla
Uygulama ilk kez açıldığında bağımsız küçük bir pencerede **4 adımlı Kurulum Sihirbazı** yalnızca bir kez başlar (bitirdiğinde veya **"Şimdilik Geç"** dediğinde AgyDesk tam ekranda açılır ve bir daha otomatik çıkmaz):

1. **Tanışalım (İsteğe Bağlı):** Adını ve kullanım amacını (Öğrenci, Yazılım, Araştırma, Kişisel) seç.
2. **AI & Giriş (Tek Tık):**
   - `agy` CLI bilgisayarında kurulu değilse **"⚡ Terminali Aç (Sadece Enter'a Bas)"** butonuna bas — terminal komutu hazır şekilde açar, sana sadece **Enter**'a basmak kalır.
   - Öğrenciysen ve henüz Gemini paketin yoksa sihirbaz seni doğrudan [**Google AI Öğrenci Planı**](https://gemini.google/students/) sayfasına yönlendirir.
   - **"🔑 Tarayıcıda Google ile Giriş Yap"** butonuna basıp hesabını bağla.
3. **Görünüm:** Canlı önizlemeyle temanı ve yazı boyutunu (`%90` – `%120`) seç.
4. **Hazırsın:** Seçtiğin profile göre hızlı başlangıç kartlarıyla hemen çalışmaya başla.

### 3. Kullanmaya Başla
Hepsi bu kadar! Kurulum sihirbazına veya güncelleme kontrolüne istediğin zaman sağ üstteki **⚙ Ayarlar → 🚀 Başlangıç & Güncelleme** menüsünden tekrar ulaşabilirsin.

---

## Öne Çıkan Özellikler

- **13 Birleşik Tema & Ergonomi Modları (`⇄`):** Karanlık, yüksek kontrast, monokrom ve düşük göz yorgunluğu temaları. Her tema kartındaki `⇄` düğmesiyle alternatif ergonomi tonuna geçebilirsin.
- **Her Monitöre ve Ekrana Uyarlanabilir Görüntü:** Her kullanıcının ekranı farklıdır (laptop IPS/OLED ekranları, harici ofis/oyun monitörleri, farklı parlaklık ve renk gamları). AgyDesk varsayılan olarak tüm standart ekranlarda dengeli ve okunaklı çalışan evrensel profil ile açılır; kendi monitörüne göre **tema varyantları (`⇄`)** ve **yazı boyutu (`%90`–`%120`)** ile görüntüyü anında özelleştirebilirsin. *(Belirli donanım panelleri için eklenen özel renk kalibrasyonları yalnızca o donanım algılandığında devreye girer; diğer monitörlerin görüntüsünü bozmaz.)*
- **Sekme Grupları & Çoklu Çalışma Alanı:** Notlarını, dokümanlarını ve AI oturumlarını renkli sekme gruplarıyla düzenli tut.
- **Yormayan Güncelleme Bildirimi:** Gün içi geliştirme değişiklikleriyle seni rahatsız etmez. Yalnızca yeni bir kararlı sürüm (GitHub Release) yayınlandığında varsayılan **3 günde bir** (Ayarlar'dan **Haftada bir** veya **Kapalı** yapılabilir) sessizce haber verir.
- **Verilerin Yerelde Tutulur & Çevrimdışı Çalışır:** Kişisel notların (`notes/`), sohbet veritabanın (`agydesk.db`), arayüz fontların, KaTeX matematik motorun ve Mermaid diyagram kütüphanen doğrudan bilgisayarında saklanır; internet olmadan da notlarını, formüllerini ve diyagramlarını açıp düzenleyebilirsin. *(Bulut AI modelleri seçildiğinde ilgili istemin `agy` CLI üzerinden seçili model sağlayıcısına, sesli okuma özelliği açıldığında ise okunacak metin parçalarının `edge-tts` servisine iletildiğini unutma; tam çevrimdışı AI için yerel **Ollama** seçilebilir.)*
- **Yerel AI Desteği (Ollama):** Bulut kotası veya internet olmadan yerel `http://localhost:11434` üzerinden Ollama modelleriyle çalışabilir.

---

## 🧠 Zihin Ağacı & Sinaptik Hafıza (İkinci Beyin) *(Aktif Geliştirme)*

AgyDesk, yalnızca düz not dosyaları saklamaz; notlarını ve sohbet oturumlarını canlı bir **zihin ağacına / sinaptik bilgi grafına** ([memory_graph.rs](src-rust/src/memory_graph.rs)) dönüştürür:

- **Otomatik Düğüm & Bağlantı Çıkarımı:** Notlarındaki `[[wikilink]]` bağlantıları, `#etiket`ler, başlıklar (`#`–`###`), vurgulanan kavramlar ve kod parçaları taranarak SQLite + FTS5 tabanlı yerel bir düğüm–kenar (node–edge) grafı oluşturulur.
- **Türkçe Morfoloji & Kök Eşleştirme:** Türkçe ekler ve karakterler normalize edilerek (`fold_tr` / `stem_tr`) doğal dilde doğru bağlam bulunur.
- **Adaptif Kapı & Token Koruması:** Her soruda tüm notları modele göndermek yerine yalnızca skor eşiğini geçen en alakalı düğümleri ve kalıcı kayıtları seçer. Üst üste aynı bağlamı tekrar göndermemek için hash koruması kullanır; istersen tek tıkla (`🧠`) kapatıp **0 hafıza tokenı** harcayabilirsin.
- **Şeffaf Hafıza Çipleri & Geri Bildirim Döngüsü:** AI yanıtının altında modele hangi düğümlerin ve yaklaşık kaç tokenın aktarıldığı (`🧠 ~tok · ms`) görünür. İlgisiz bir bağlamı `×` ile işaretlediğinde sistem bunu kara listeye alır ve ağırlıklarını zamanla sana göre kalibre eder.
- **📌 Kalıcı Hafıza & 🩺 Hafıza Doktoru:** Önemli kararları tek tıkla hem SQLite hafızasına hem de Markdown kasasına kalıcı olarak sabitleyebilir; **Hafıza Doktoru** ile graf sağlığını denetleyip gürültülü kayıtları temizleyebilirsin.
- **Bağımsız `agydesk-mem` CLI:** AgyDesk dışındaki terminal ve hook iş akışlarından da aynı yerel zihin ağacına doğrudan erişim sağlar ([mem_bin.rs](src-rust/src/mem_bin.rs)).

---

## Güncelleme Nasıl Yapılır?

Yeni sürüm bildirimi geldiğinde:
1. [Releases](https://github.com/Cavvit/agydesk/releases/latest) sayfasından yeni `AgyDesk-vX.Y.Z-win64.zip` paketini indir.
2. Açık olan AgyDesk'i kapat, ZIP içindeki dosyaları mevcut AgyDesk klasörünün üzerine çıkar.
3. Kişisel `notes/` klasörün ve `agydesk.db` veritabanın korunur.

---

## AI İzin Modları

| Mod | Kısayol | Davranış |
| --- | --- | --- |
| 🟢 **Onaylı** | `g` | Dosya değişikliklerinden önce onay kartı gösterir (`--mode accept-edits`) |
| 🟡 **Akıllı** | `y` | Rutin işleri yapar, riskli adımlarda onay ister (`--mode auto`) |
| 🔴 **Tam Otomatik** | `r` | Onay beklemeden doğrudan uygular (`--dangerously-skip-permissions`) |

---

<details>
<summary><strong>Geliştiriciler, Kaynak Koddan Derleme & Android (Termux) Kurulumu</strong></summary>

### Manuel `agy` CLI Kurulumu (PowerShell)
```powershell
irm https://antigravity.google/cli/install.ps1 | iex
```

### Kaynak Koddan Çalıştırma / Derleme (Windows)
```powershell
# Rust Release Derlemesi (Masaüstü + Kasa Güvenlik Kalkanı + Zihin Ağacı CLI):
cargo build --manifest-path src-rust/Cargo.toml --release --bin AgyDesk --bin agydesk-guard --bin agydesk-mem

# Python Backend Alternatifi:
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765
python -m pytest tests -q
```

### Haftalık / Aralıklı Yeni Sürüm Yayınlama
```powershell
.\scripts\Yeni_Surum_Yayinla.ps1 -Version "2.1.0" -Notes "- Yeni özellikler" -Publish
```

### Tablet / Android (Termux) Kullanımı
```bash
git clone https://github.com/Cavvit/agydesk.git ~/ai-workstation
cd ~/ai-workstation
pip install -r requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765
# Tarayıcıda aç: http://127.0.0.1:8765
```

### Varsayılan Model Eşlemesi (`agy` CLI)
- **Genel sohbet / orkestrasyon:** `gemini-4-hydrogen-{low|medium|high|xhigh}`
- **Mühendislik / simülasyon / kontrol:** `gemini-4-argon-low` (`--thinking off`)
- **Kodlama / PCB / mimari:** `claude-sonnet-5-5-low` (`--thinking off`)
- **Ağır matematik / ispat / konsey:** `claude-opus-5-5-low` (`--thinking off`)
- **Yerel / çevrimdışı fallback:** Ollama (`http://localhost:11434`, `qwen2.5:14b`)

Her AI oturumu kendi `conversation_id` değerini SQLite'da saklar ve `--conversation <id>` ile çok turlu bağlamı korur (`/clear` ile sıfırlanır).

</details>

---

## Lisans

Bu proje [MIT Lisansı](LICENSE) ile lisanslanmıştır.
*(Derlenmiş Windows ikili dosyaları Git geçmişinde tutulmaz; yalnızca [GitHub Releases](https://github.com/Cavvit/agydesk/releases/latest) üzerinden dağıtılır.)*
