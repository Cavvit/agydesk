"""Generate AgyPet static .mp3 voice clips via ElevenLabs API (stdlib only)."""

import json
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "frontend" / "pet_voices"

# ElevenLabs Voice IDs: https://elevenlabs.io/app/voice-library
# For authentic Minion Turkish speech, clone a Minion voice in ElevenLabs Studio and set:
#   $env:ELEVENLABS_MINION_VOICE_ID="your_cloned_voice_id"
# When ELEVENLABS_MINION_VOICE_ID is set, raw cloned audio is kept clean (no artificial pitch warp!).
CLONED_MINION_VOICE_ID = os.environ.get("ELEVENLABS_MINION_VOICE_ID", "").strip()

VOICE_IDS = {
    "deadpool": "IKne3meq5aSn9XLyUdCD",  # Charlie - Deep, Confident, Energetic
    "jarvis": "onwK4e9ZLuTAKqWW03F9",    # Daniel - Steady Broadcaster (British)
    "vader": "pNInz6obpgDQGcFmaJgB",     # Adam - Dominant, Firm
    "minion": CLONED_MINION_VOICE_ID or "IKne3meq5aSn9XLyUdCD",
}

VOICE_SETTINGS = {
    "deadpool": {"stability": 0.35, "similarity_boost": 0.80, "style": 0.55, "use_speaker_boost": True},
    "jarvis":   {"stability": 0.65, "similarity_boost": 0.80, "style": 0.20, "use_speaker_boost": True},
    "vader":    {"stability": 0.70, "similarity_boost": 0.85, "style": 0.15, "use_speaker_boost": True},
    "minion":   {"stability": 0.38, "similarity_boost": 0.84, "style": 0.62, "use_speaker_boost": True},
}

POST_FFMPEG_FILTER = {
    # Skip pitch shift when user supplied a real cloned Minion voice ID!
    "minion": (
        "highpass=f=110,equalizer=f=3000:t=q:w=0.8:g=1.6"
        if CLONED_MINION_VOICE_ID
        else (
            "rubberband=pitch=1.42:tempo=0.92:formant=shifted:pitchq=quality:transients=crisp,"
            "highpass=f=120,equalizer=f=2900:t=q:w=0.9:g=2.0,"
            "loudnorm=I=-16:TP=-1.5:LRA=11"
        )
    ),
}

# Expressive Minion non-verbal reaction / giggle clips (auto-loaded by pet.html via manifest.json)
MINION_SFX_CLIPS = [
    ("sfx_giggle",  "He-he-hee! Hahaha! Hihihi!"),
    ("sfx_snicker", "Hihihi... hehe!"),
    ("sfx_bello",   "Bello!"),
    ("sfx_banana",  "Ba-na-naaa!"),
    ("sfx_huh",     "Hmmm? Whaaat?!"),
    ("sfx_whoa",    "Woooah! Ayayay!"),
    ("sfx_yay",     "Vuhuuu! Yeeey!"),
    ("sfx_oops",    "Uh-oh!"),
]

CLIPS = [
    ("g_welcome",   "Hoş geldin!"),
    ("g_morning",   "Günaydın!"),
    ("g_afternoon", "Selam, kolay gelsin!"),
    ("g_evening",   "İyi akşamlar!"),
    ("g_night",     "Gece mesaisi mi?"),
    ("q01", "Güç seninle olsun, bug'lar uzak!"),
    ("q02", "Ben senin babanım... şaka, robotun!"),
    ("q03", "Kırmızı hapı mı seçtin, yine kahve mi?"),
    ("q04", "I'll be back... kahve alıp geliyorum."),
    ("q05", "88 mil saate çıkınca görüşürüz!"),
    ("q06", "Houston, bir problemimiz yok... şimdilik."),
    ("q07", "Tek kahve hepsine hükmeder!"),
    ("q08", "You shall not pass! Mola vermeden."),
    ("q09", "Katmanlarımız var... soğan gibi!"),
    ("q10", "Kaptan Jack gibi plansız ama havalı!"),
    ("q11", "Bello! Banana?!"),
    ("q12", "Papaya! Bido bido!"),
    ("q13", "Tulaliloo ti amo!"),
    ("q14", "Sonsuzluğa ve ötesine!"),
    ("q15", "That's what she said!"),
    ("q16", "How you doin'?"),
    ("q17", "Tehlikede değilim, işin kendisiyim!"),
    ("q18", "D'oh! Yine mi noktalı virgül?"),
    ("q19", "Wubba lubba dub dub!"),
    ("q20", "Reddedemeyeceğin bir mola teklifi..."),
    ("q21", "Hayat bir kutu çikolata gibidir..."),
    ("q22", "Royale with Cheese!"),
    ("q23", "Komutan Logar, bir cisim yaklaşıyor!"),
    ("q24", "Dünyalı, bu ne sıcaktır?"),
    ("q25", "Benim kafamda deli sorular..."),
    ("q26", "Yılmaz, biz ne yaşıyoruz ya?"),
    ("q27", "O gemi bir gün gelecek!"),
    ("q28", "Zeki Müren de bizi görecek mi?"),
    ("q29", "Mahmut Hoca görmesin, odaklan!"),
    ("q30", "It's fine. Everything is fine."),
    ("q31", "Works on my machine!"),
    ("q32", "404: Motivasyon yok, kahve yükleniyor."),
    ("q33", "Stonks!"),
]

CHARACTER_CLIPS = {
    "deadpool": [
        ("g_welcome",   "Hoş geldin!"),
        ("g_morning",   "Günaydın!"),
        ("g_afternoon", "Selam, kolay gelsin!"),
        ("g_evening",   "İyi akşamlar!"),
        ("g_night",     "Gece mesaisi mi?"),
        ("dp01", "Selam yakışıklı! Bugün kaç bug'ı tarihe gömüyoruz?"),
        ("dp02", "Dördüncü duvarı yine kırdım, umarım sigorta karşılıyordur!"),
        ("dp03", "Kod yazarken bu kadar ciddi olma, altı üstü dünyayı kurtarıyoruz."),
        ("dp04", "Kahve molası nerede? Çimiçanga da olur, hiç seçmem!"),
        ("dp05", "Bak yine bana tıkladın... Biliyorum, kırmızı tayt çok çekici."),
        ("dp06", "Bu hatayı ben yapmadım, klavye kendi kendine bastı... yeminle!"),
        ("dp07", "Maksimum efor! Ama önce şu kahveden bir yudum alayım."),
        ("dp08", "Senaristler bu sahneyi kesmeden şu işi bitirelim mi?"),
        ("dp09", "Beni küçümseme, masaüstünün en havalı maskotuyum."),
        ("dp10", "Yine mi Stack Overflow? Merak etme, kimseye söylemem."),
        ("dp11", "Bir saniye... Bu kodu gerçekten sen mi yazdın? Şaka şaka, harika!"),
        ("dp12", "Bütün gün ekrana bakmaktan gözlerin kare oldu, azıcık esne!"),
        ("dp13", "Wolverine burada olsaydı şimdiye kadar çoktan söylenmişti."),
        ("dp14", "Plan mı? Benim hiç planım olmadı ki, doğaçlama gidiyoruz!"),
        ("dp15", "Kontrol S'ye bas! İçimden bir ses birazdan elektrikler gidecek diyor."),
    ],
    "minion": [
        ("g_welcome",   "Bello! Hoş geldin! Bido bido!"),
        ("g_morning",   "Bello! Günaydın! Kahve zamanı, hihihi!"),
        ("g_afternoon", "Papaya! Selam, kolay gelsin!"),
        ("g_evening",   "Bido bido! İyi akşamlar!"),
        ("g_night",     "Gece mesaisi mi? Pii-kaa-buu!"),
        ("mn01", "Bello! Bido bido! Bugün kodlar şakır şakır akıyor mu?"),
        ("mn02", "Papaya! Kahve yoksa çalışma yok! Hihihi!"),
        ("mn03", "Bip-bop, bzzzz! Bir bug yakaladım, hemen yiyorum!"),
        ("mn04", "Tulaliloo ti amo! Ama önce Kontrol S'ye bas patron!"),
        ("mn05", "Vuhuuu! Masaüstünde takla atıyorum, yakala!"),
        ("mn06", "Banana?! Yoksa çikolata mı? İkisi de olur, bido bido!"),
        ("mn07", "Ayayay! Ekrana bu kadar yaklaşma, gözlerin kamaşır!"),
        ("mn08", "Hihihi! Bana tıkladın, gıdıklandım ya!"),
        ("mn09", "Pii-kaa-buu! Mola zamanı geldi mi? Bence geldi!"),
        ("mn10", "Brrrum brrrum! İşlemci ısınıyor, kahve getir!"),
        ("mn11", "La la laa! Bugün her şey yolunda, değil mi? Bip!"),
        ("mn12", "Poopaye! Şaka şaka, hiçbir yere gitmiyorum!"),
        ("mn13", "Zıııp! Bir fikir geldi! Hemen not al!"),
        ("mn14", "Oooo! Bu satır çok havalı olmuş, alkış!"),
        ("mn15", "Mımm... Uyku mu geldi? Bir yudum su iç, hop uyan!"),
        ("party_wait", "Klonlarım gelince parti yapıyoruz, muzlu pasta benden... Acaba gelmeyecekler mi? Yok yok, gelirler kesin!"),
        ("party_start", "Geldiler işte! Muzlu pasta partisi başlıyor!"),
        ("party_end", "Harika partiydi! Pasta da efsaneydi, görüşürüz klonlar!"),
    ],
}


def synth_clip(api_key: str, voice_id: str, text: str, settings: dict, dest: Path) -> None:
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"
    payload = json.dumps({
        "text": text,
        "model_id": "eleven_multilingual_v2",
        "voice_settings": settings,
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        method="POST",
        headers={
            "xi-api-key": api_key,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg",
        },
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        dest.write_bytes(resp.read())


def main() -> int:
    api_key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    if not api_key:
        print("Hata: ELEVENLABS_API_KEY ortam değişkeni boş.")
        print('Örnek: $env:ELEVENLABS_API_KEY="sk_..."; python scripts/generate_pet_voices.py deadpool')
        return 1

    args = sys.argv[1:]
    force = "--force" in args
    targets = [a for a in args if a != "--force"] or ["deadpool"]
    for char in targets:
        vid = VOICE_IDS.get(char, "").strip()
        if not vid:
            print(f"Atlandı [{char}]: VOICE_IDS['{char}'] boş. ElevenLabs Voice ID girin.")
            continue

        char_dir = OUT_DIR / char
        char_dir.mkdir(parents=True, exist_ok=True)
        settings = VOICE_SETTINGS.get(char, {"stability": 0.5, "similarity_boost": 0.75})
        clips = list(CHARACTER_CLIPS.get(char, CLIPS))
        if char == "minion":
            clips = clips + MINION_SFX_CLIPS

        print(f"--- {char} ({len(clips)} klip, voice_id={vid}) ---")
        ok_clips = []
        ok_sfx = []
        for clip_id, text in clips:
            dest = char_dir / f"{clip_id}.mp3"
            if not force and dest.exists() and dest.stat().st_size > 100:
                print(f"  [mevcut] {clip_id}.mp3")
                if clip_id.startswith("sfx_"):
                    ok_sfx.append(clip_id[4:])
                else:
                    ok_clips.append(clip_id)
                continue
            try:
                synth_clip(api_key, vid, text, settings, dest)
                flt = POST_FFMPEG_FILTER.get(char)
                if flt and shutil.which("ffmpeg"):
                    tmp = dest.with_suffix(".tmp.mp3")
                    subprocess.run(
                        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(dest), "-af", flt, "-b:a", "128k", str(tmp)],
                        check=True,
                    )
                    tmp.replace(dest)
                if clip_id.startswith("sfx_"):
                    ok_sfx.append(clip_id[4:])
                else:
                    ok_clips.append(clip_id)
                print(f"  [ok]     {clip_id}.mp3")
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", errors="replace")
                print(f"  [HATA]   {clip_id}.mp3 -> HTTP {e.code}: {body[:200]}")
                return 1
            except Exception as e:
                print(f"  [HATA]   {clip_id}.mp3 -> {e}")
                return 1

        if char == "minion":
            manifest = {
                "cloned": True,
                "custom_voice": bool(CLONED_MINION_VOICE_ID),
                "voice_id": vid,
                "clips": ok_clips,
                "sfx": ok_sfx,
            }
            (char_dir / "manifest.json").write_text(
                json.dumps(manifest, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            print(f"  [manifest] {char_dir / 'manifest.json'} ({len(ok_clips)} klip, {len(ok_sfx)} sfx)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
