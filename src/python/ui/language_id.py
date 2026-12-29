"""Which language a question or an answer is written in, without a network or a
model: the script settles most languages, common words and letters the rest.

An unclear text ("OK", "42", a name) yields "" so that the caller can keep the
language of the conversation. Standard library only.
"""

from __future__ import annotations

import re
from typing import Any

# English and own name of every language the Studio can hear or speak.
LANGUAGES = {
    "ar": ("Arabic", "العربية"), "bg": ("Bulgarian", "български"), "cs": ("Czech", "čeština"),
    "da": ("Danish", "dansk"), "de": ("German", "Deutsch"), "el": ("Greek", "ελληνικά"),
    "en": ("English", "English"), "es": ("Spanish", "español"), "et": ("Estonian", "eesti"),
    "fa": ("Persian", "فارسی"), "fi": ("Finnish", "suomi"), "fr": ("French", "français"),
    "he": ("Hebrew", "עברית"), "hi": ("Hindi", "हिन्दी"), "hr": ("Croatian", "hrvatski"),
    "hu": ("Hungarian", "magyar"), "id": ("Indonesian", "bahasa Indonesia"),
    "it": ("Italian", "italiano"), "ja": ("Japanese", "日本語"), "ko": ("Korean", "한국어"),
    "lt": ("Lithuanian", "lietuvių"), "lv": ("Latvian", "latviešu"), "nl": ("Dutch", "Nederlands"),
    "no": ("Norwegian", "norsk"), "pl": ("Polish", "polski"), "pt": ("Portuguese", "português"),
    "ro": ("Romanian", "română"), "ru": ("Russian", "русский"), "sk": ("Slovak", "slovenčina"),
    "sl": ("Slovenian", "slovenščina"), "sv": ("Swedish", "svenska"), "th": ("Thai", "ไทย"),
    "tr": ("Turkish", "Türkçe"), "uk": ("Ukrainian", "українська"), "vi": ("Vietnamese", "tiếng Việt"),
    "zh": ("Chinese", "中文"),
}

_SCRIPTS = {
    "latin": re.compile(r"[A-Za-z\u00c0-\u024f\u1e00-\u1eff]"),
    "kana": re.compile(r"[\u3040-\u30fa\u30fc-\u30ff\uff66-\uff9d]"),
    "han": re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]"),
    "ko": re.compile(r"[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]"),
    "cyrillic": re.compile(r"[\u0400-\u052f]"),
    "arabic": re.compile(r"[\u0600-\u06ff\u0750-\u077f]"),
    "el": re.compile(r"[\u0370-\u03ff\u1f00-\u1fff]"),
    "hi": re.compile(r"[\u0900-\u097f]"),
    "he": re.compile(r"[\u0590-\u05ff]"),
    "th": re.compile(r"[\u0e00-\u0e7f]"),
}
# One of these characters says about as much as this many letters.
_DENSITY = {"kana": 2, "han": 3, "ko": 2}

_WORDS = {
    "en": (
        "the is are was were what which who how why when where do does did can could would should will you "
        "your i my me we they he she it its this that these those and or but not of to in on with for from "
        "about there have has had be been a an tell explain describe write show give please hello hi thanks "
        "thank yes if as by at some any many much people see picture only all into than then no use used "
        "using shows new"),
    "es": (
        "el la los las es son está están qué cuál cuáles quién cómo cuándo dónde cuánto cuántos cuántas "
        "puedes puede tú tu yo mi me nosotros ellos ella esto esta este ese esa y o pero no de del en con "
        "para por un una hay hola gracias favor sí muy más cuéntame explica describe escribe dime haz ves "
        "imagen que se lo como cuando porque gente cuento chiste ya sin sobre todos ser hacer entre desde "
        "hasta también si le nos usted dos muestra"),
    "fr": (
        "l' d' n' s' j' le la les est sont était quoi quel quelle quels quelles qui comment quand où combien pourquoi peux "
        "pouvez tu vous je mon ma mes nous ils elle ce cette ces cet et ou mais ne pas de du des en dans avec "
        "pour par un une il y bonjour salut merci oui très plus explique décris écris dis fais vois image que "
        "qu'est c'est au aux sur s'il voir moi toi raconte blague va ça être fait tous toutes si sans entre "
        "cela comme deux aussi votre vos sa ses son leur a été lors impossible montre"),
    "pt": (
        "o a os as é são está estão que qual quais quem como quando onde quanto quantos quantas você vocês "
        "pode eu meu minha nós eles ela isto isso esta este essa esse e ou mas não de do da dos das em no na "
        "nos nas com para por um uma há olá oi obrigado obrigada sim muito mais explique descreva escreva "
        "diga faça vê imagem porquê ser ao à pelo pela sem sobre entre também se já foi seu sua mostra podem"),
    "de": (
        "der die das ist sind war was welche welcher welches wer wie warum wann wo wieviel viele kannst "
        "können kann du sie ich mein meine wir er es dies diese dieser dieses und oder aber nicht kein keine "
        "von zu zum zur im in mit für auf aus ein eine einen einem einer gibt hallo danke bitte ja sehr mehr "
        "erkläre beschreibe schreibe sag siehst bild den dem auch über mir wird werden wurde wurden als an "
        "bei nach vom beim nur noch alle hat haben sich dass wenn zeigt ob sein"),
    "it": (
        "l' d' il lo la gli le è sono era che cosa cos'è quale quali chi come quando dove quanto quanti quante "
        "perché puoi può tu io mio mia noi loro lei questo questa questi quello e o ma non di del della dei "
        "delle in nel nella con per da un una c'è ci ciao grazie sì molto più spiega spiegami descrivi scrivi "
        "dimmi vedi immagine si anche raccontami racconta mi ti ai alla alle dal dalla sul sulla sulle essere "
        "stato stata senza tra se già mostra due"),
    "nl": (
        "de het een is zijn was wat welke wie hoe waarom wanneer waar hoeveel kun kan kunt jij je u ik mijn "
        "wij we zij ze dit dat deze die en of maar niet geen van naar in met voor op uit er hallo bedankt "
        "dank alsjeblieft ja heel meer leg beschrijf schrijf zeg zie afbeelding foto ook over mij te wordt "
        "worden werd als bij alle nog heeft hebben zich dan door toont mensen"),
    "sv": (
        "är var vad vilken vilket vilka vem hur varför när kan du ni jag min mitt vi de han hon det den detta "
        "dessa och eller men inte av till i på med för från ett en finns hej tack snälla ja mycket mer "
        "förklara beskriv skriv säg ser bilden också om mig att som har mår ska vid alla bara blir utan över "
        "efter visar under ingen inga"),
    "da": (
        "er var hvad hvilken hvilket hvilke hvem hvordan hvorfor hvornår hvor kan du i jeg min mit vi de han "
        "hun det den dette disse og eller men ikke af til på med for fra et en findes hej tak ja meget mere "
        "forklar beskriv skriv sig ser billedet også om mig at som noget har fortæl skal ved alle kun bliver "
        "uden over efter viser under når ingen kunne være blev fejl hvis denne end må"),
    "no": (
        "er var hva hvilken hvilket hvilke hvem hvordan hvorfor når hvor kan du dere jeg min mitt vi de han "
        "hun det den dette disse og eller men ikke av til på med for fra et en finnes hei takk ja veldig mer "
        "forklar beskriv skriv si ser bildet også om meg å som noe har fortell skal ved alle bare blir uten "
        "over etter viser under ingen kunne være ble feil hvis denne enn må bruk"),
    "fi": (
        "on ovat oli mikä mitä mitkä kuka kuinka miten miksi milloin missä montako voitko voi sinä minä minun "
        "me he hän se tämä nämä tuo ja tai mutta ei en kanssa hei moi kiitos kyllä hyvin enemmän selitä "
        "kuvaile kirjoita kerro näet kuva kuvassa myös että jos ole olla voida kun vain kaikki tämän sen "
        "siitä joka jotka eivät saa sekä mukaan käytä käytetään näyttää kuin"),
    "et": (
        "on oli mis mida milline kes kuidas miks millal kus palju kas sa sina ma mina minu me nad ta see need "
        "ja või aga ei ole koos tere aitäh palun jah väga rohkem selgita kirjelda kirjuta ütle näed pilt "
        "pildil ka et kui olla saa võib ainult kõik selle seda mille ning siis tuleb näitab kasuta"),
    "pl": (
        "jest są był co jaki jaka jakie który która kto jak dlaczego kiedy gdzie ile czy możesz może ty ja "
        "mój moja my oni ona ten ta to te i lub ale nie z ze do w na dla od cześć dzień dobry dziękuję proszę "
        "tak bardzo więcej wyjaśnij opisz napisz powiedz widzisz obraz obrazie się mi o że być można jako "
        "przez przy po tylko wszystkie jeśli został tego pokazuje przed oraz"),
    "cs": (
        "je jsou byl co jaký jaká jaké který která kdo jak proč kdy kde kolik můžeš může ty já můj moje my "
        "oni ona ten ta to tyto a nebo ale ne není z do v na pro od ahoj dobrý den děkuji prosím ano velmi "
        "více vysvětli popiš napiš řekni vidíš obrázek obrázku se mi o že jsem být byla lze jako při po pouze "
        "jen všechny pokud tento tato toto bez než nebyl nelze ze ve ukazuje"),
    "sk": (
        "je sú bol čo aký aká aké ktorý ktorá kto ako prečo kedy kde koľko môžeš môže ty ja môj moja my oni "
        "ona ten tá to tieto a alebo ale nie z do v na pre od ahoj dobrý deň ďakujem prosím áno veľmi viac "
        "vysvetli opíš napíš povedz vidíš obrázok obrázku sa mi o že som byť bola možno pri po iba len všetky "
        "ak pokiaľ tento táto toto bez než nemožno zo vo ukazuje"),
    "sl": (
        "je so bil kaj kakšen kakšna kateri katera kdo kako zakaj kdaj kje koliko ali lahko ti jaz moj moja "
        "mi oni ona ta to te in ampak ne ni iz do v na za od živjo dober dan hvala prosim ja zelo več razloži "
        "opiši napiši povej vidiš sliki slika se da sem biti bila bilo mogoče kot pri po samo vse če ker brez "
        "niso prikazuje ob ki pa naj"),
    "hr": (
        "je su bio što kakav kakva koji koja tko kako zašto kada gdje koliko možeš može li ti ja moj moja mi "
        "oni ona taj ta to ovo i ili ali ne nije iz do u na za od bok dobar dan hvala molim da vrlo više "
        "objasni opiši napiši reci vidiš slici slika se sam biti bila bilo moguće kao pri po samo sve ako jer "
        "bez nisu prikazuje uz koje kojeg već"),
    "hu": (
        "a az van vannak volt mi mit milyen melyik ki hogyan hogy miért mikor hol hány mennyi tudsz tud te én "
        "enyém ők ő ez ezek és vagy de nem egy szia jó napot köszönöm kérlek igen nagyon több magyarázd írd "
        "le mondd látsz kép képen is meg ha csak minden ezt azt kell lehet sem mutat"),
    "ro": (
        "este sunt era ce care cine cum de când unde cât câte câți poți poate tu eu meu mea noi ei ea acesta "
        "aceasta aceste și sau dar nu din la în cu pentru pe un o bună salut mulțumesc rog da foarte mai mult "
        "explică descrie scrie spune vezi imagine imaginea se îmi că fi fost toate numai fără dacă nici arată "
        "prin după ale ai au a"),
    "tr": (
        "bir bu şu o ne nedir hangi kim nasıl neden niçin zaman nerede kaç mi mı mu mü musun misin sen ben "
        "benim biz onlar ve veya ama değil ile için var yok merhaba selam teşekkürler teşekkür lütfen evet "
        "çok daha açıkla anlat yaz söyle görüyorsun resimde resim da de ki gibi olarak olan her tüm sadece "
        "yalnızca eğer kadar göre bulunamadı gösterir edilemedi"),
    "id": (
        "adalah itu ini apa yang mana siapa bagaimana mengapa kenapa kapan di berapa bisa bisakah kamu anda "
        "saya aku kami kita mereka dia dan atau tetapi tapi tidak bukan dari ke dengan untuk pada ada halo "
        "terima kasih tolong ya sangat lebih jelaskan gambarkan tulis katakan lihat gambar juga akan telah "
        "oleh sebagai semua hanya jika menampilkan"),
    "vi": (
        "là gì nào ai như thế tại sao khi đâu bao nhiêu có không thể bạn tôi của chúng ta họ này đó và hoặc "
        "nhưng với cho từ một những các xin chào cảm ơn vui lòng rất hơn giải thích mô tả viết nói thấy hình "
        "ảnh trong được người hãy"),
    "lt": (
        "yra buvo kas ką koks kokia kuris kuri kaip kodėl kada kur kiek ar gali tu aš mano mes jie ji jis šis "
        "ši tai ir arba bet ne iš į su už labas ačiū prašau taip labai daugiau paaiškink aprašyk parašyk "
        "pasakyk matai paveikslėlyje kad man"),
    "lv": (
        "ir bija kas ko kāds kāda kurš kura kā kāpēc kad kur cik vai vari tu es mans mēs viņi viņa viņš šis "
        "šī tas un bet ne nav no uz ar par sveiki paldies lūdzu jā ļoti vairāk paskaidro apraksti uzraksti "
        "pasaki redzi attēlā man lai"),
    "ru": (
        "что это как кто где когда почему какой какая какие сколько ты вы я мы он она они и или но не нет из "
        "к в на от за для с по при есть был была быть может можешь можно привет здравствуйте спасибо "
        "пожалуйста да очень расскажи опиши напиши скажи видишь картинке изображении если только все его дела "
        "показывает"),
    "uk": (
        "що це як хто де коли чому який яка які скільки ти ви я ми він вона вони і й та або але не ні із з до "
        "в у на від за для по при є був була бути може можеш можна привіт дякую будь ласка так дуже розкажи "
        "опиши напиши скажи бачиш картинці зображенні якщо лише тільки всі його немає вже"),
    "bg": (
        "какво това е са съм си как кой коя кое къде кога защо какъв каква колко ти вие аз ние той тя те и "
        "или но не от към в във на за с със по при има беше бъде може можеш ли здравей здравейте благодаря "
        "моля да много разкажи опиши напиши кажи виждаш снимка снимката изображението ако само всички го се "
        "ще бил тази този тези като"),
}
_LETTERS = {
    "es": "ñ¿¡áéíóú", "fr": "êœùëîûçéèàâô", "pt": "ãõáéíóúçâêôà", "de": "ßäöü", "it": "ìòèàùé", "nl": "ëï",
    "sv": "åäö", "da": "æøå", "no": "æøå", "fi": "äö", "et": "õäöü", "pl": "ąęłńśźżćó",
    "cs": "ěřůžščáéíýúťďň", "sk": "ľĺŕôäďžščáéíýúťň", "sl": "čšž", "hr": "ćđčšž", "hu": "őűáéíóúöü",
    "ro": "ășțşţâî", "tr": "ğışçöü", "lt": "ėįųūąčšžę", "lv": "āēīūķļņģčšž",
    "vi": "ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹáàéèíìóòúùýâêôãõ",
    "ru": "ыэёъ", "uk": "іїєґ", "bg": "ъ",
}


def _weights(table: dict[str, Any]) -> dict[str, dict[str, float]]:
    """Per item the languages that use it; one shared by many counts for less."""
    found: dict[str, set[str]] = {}
    for language, items in table.items():
        for item in items:
            found.setdefault(item, set()).add(language)
    return {item: {lang: 1 / len(langs) ** .7 for lang in langs} for item, langs in found.items()}


_WORD_WEIGHTS = _weights({lang: words.split() for lang, words in _WORDS.items()})
_LETTER_WEIGHTS = _weights(_LETTERS)
_TOKEN = re.compile(r"[^\W\d_]+(?:'[^\W\d_]+)*")


def _by_words(text: str, hint: str, least: float, among: tuple = ()) -> str:
    """The language of the common words and letters in ``text``."""
    scores: dict[str, float] = {}
    for token in _TOKEN.findall(text):
        # "l'image", "what's": the parts are the common words.
        head, mark, tail = token.partition("'")
        for word in (token, head + mark, head, tail) if mark else (token,):
            for lang, weight in _WORD_WEIGHTS.get(word, {}).items():
                scores[lang] = scores.get(lang, 0) + weight
    for letter in set(text):
        for lang, weight in _LETTER_WEIGHTS.get(letter, {}).items():
            scores[lang] = scores.get(lang, 0) + weight * .8
    if among:
        scores = {lang: score for lang, score in scores.items() if lang in among}
    if not scores:
        return ""
    if hint in scores:                       # a tie stays in the conversation's language
        scores[hint] += .3
    ranked = sorted(scores.items(), key=lambda item: -item[1])
    best, score = ranked[0]
    second = ranked[1][1] if len(ranked) > 1 else 0
    return best if score >= least and score - second >= .12 * score else ""


def detect_language(text: Any, hint: str = "", *, least: float = .45) -> str:
    """The language code of ``text``, or "" when it is not clear.

    ``hint`` (the language so far) settles close calls. ``least`` is the evidence
    a text in Latin letters needs: about one unmistakable word per point.
    """
    text = str(text or "").replace("\u2019", "'").lower()
    counts = {name: len(pattern.findall(text)) * _DENSITY.get(name, 1) for name, pattern in _SCRIPTS.items()}
    counts["cjk"] = counts.pop("kana") + counts.pop("han")
    script = max(counts, key=lambda name: counts[name])
    if not counts[script]:
        return ""
    if script == "latin":
        return _by_words(text, hint, least)
    if script == "cjk":
        return "ja" if _SCRIPTS["kana"].search(text) or hint == "ja" else "zh"
    if script == "cyrillic":
        found = _by_words(text, hint, 0, ("ru", "uk", "bg"))
        if found or hint in ("ru", "uk", "bg"):
            return found or hint
        # Bulgarian does without letters that hardly any Russian sentence lacks.
        return "bg" if counts[script] > 45 and not re.search("[ыэёь]", text) else "ru"
    if script == "arabic":
        return "fa" if re.search("[پچژگ]", text) else "ar"
    return script


def _text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    return " ".join(part.get("text", "") for part in content or [] if isinstance(part, dict))


def ask_for_language(messages: list[dict], language: str) -> list[dict]:
    """A copy of ``messages`` whose last question asks for an answer in ``language``.

    Models drift to the language of earlier turns or to English. The request goes
    with the question because not every model follows a system message, and it is
    not kept in the history. An all-English conversation is left as it is.
    """
    last = next((i for i in range(len(messages) - 1, -1, -1) if messages[i].get("role") == "user"), None)
    if last is None or language not in LANGUAGES:
        return messages
    if language == "en" and all(
            detect_language(_text_of(m.get("content")), least=1.5) in ("", "en")
            for m in messages[:last] if m.get("role") != "system"):
        return messages
    name, own = LANGUAGES[language]
    label = name if name == own else f"{name} ({own})"
    return attach_request(messages, f"Answer in {label}, unless another language is asked for.")


def attach_request(messages: list[dict], request: str) -> list[dict]:
    """A copy of ``messages`` with a note to the model after the last question."""
    last = next((i for i in range(len(messages) - 1, -1, -1) if messages[i].get("role") == "user"), None)
    if last is None:
        return messages
    note = f"\n\n[{request}]"
    question = dict(messages[last])
    content = question.get("content")
    if isinstance(content, str):
        question["content"] = content + note
    else:
        parts = [dict(part) for part in content or []]
        text = next((part for part in reversed(parts) if part.get("type") == "text"), None)
        if text is None:
            return messages
        text["text"] = f"{text.get('text', '')}{note}"
        question["content"] = parts
    return [*messages[:last], question, *messages[last + 1:]]
