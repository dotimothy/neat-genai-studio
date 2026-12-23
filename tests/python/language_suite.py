"""The answer is written and spoken in the language of the question."""

import sys
import types
import unittest
from pathlib import Path

UI = Path(__file__).resolve().parents[2] / "src" / "python" / "ui"
if str(UI) not in sys.path:
    sys.path.insert(0, str(UI))

from asr_metadata import normalize_language_code
from language_id import LANGUAGES, ask_for_language, detect_language


class DetectLanguageTests(unittest.TestCase):
    def test_questions(self):
        for language, text in {
            "en": "What do you see in this picture?", "es": "¿Qué ves en esta imagen?",
            "fr": "Que vois-tu sur cette image ?", "pt": "O que você vê nesta imagem?",
            "de": "Was siehst du auf diesem Bild?", "it": "Cosa vedi in questa immagine?",
            "nl": "Wat zie je op deze foto?", "no": "Hva ser du på dette bildet?",
            "sv": "Vad ser du på den här bilden?", "pl": "Co widzisz na tym obrazie?",
            "tr": "Bu resimde ne görüyorsun?", "vi": "Bạn thấy gì trong hình này?",
            "ru": "Что ты видишь на картинке?", "uk": "Що ти бачиш на цій картинці?",
            "bg": "Какво виждаш на тази снимка?", "el": "Τι βλέπεις;", "ar": "ماذا ترى في هذه الصورة؟",
            "hi": "इस तस्वीर में क्या है?", "ja": "これは何ですか", "zh": "图片里有什么？", "ko": "이것은 무엇입니까?",
        }.items():
            with self.subTest(language=language):
                self.assertEqual(detect_language(text), language)
                self.assertIn(language, LANGUAGES)

    def test_greetings_are_enough(self):
        for language, text in {"es": "Hola", "fr": "Bonjour", "it": "Ciao", "pt": "Olá", "en": "Hello"}.items():
            self.assertEqual(detect_language(text), language)

    def test_unclear_text_is_left_to_the_conversation(self):
        for text in ("", None, "OK", "42", "GPT-4", "E = mc²", "..."):
            self.assertEqual(detect_language(text), "")

    def test_the_conversation_settles_a_close_call(self):
        self.assertEqual(detect_language("東京", "ja"), "ja")
        self.assertEqual(detect_language("東京", "en"), "zh")

    def test_a_quoted_word_does_not_change_the_language(self):
        self.assertEqual(detect_language("How do you say こんにちは politely?"), "en")

    def test_written_forms_of_norwegian_share_a_voice(self):
        self.assertEqual({normalize_language_code(c) for c in ("no", "nb", "nn", "nn-NO")}, {"no"})


class AskForLanguageTests(unittest.TestCase):
    def test_english_conversation_is_untouched(self):
        messages = [{"role": "user", "content": "Hi there"}]
        self.assertIs(ask_for_language(messages, "en"), messages)

    def test_request_goes_with_the_question_but_not_into_the_history(self):
        image = {"type": "image", "image": "data:"}
        messages = [{"role": "user", "content": [image, {"type": "text", "text": "これは何ですか"}]}]
        sent = ask_for_language(messages, "ja")
        self.assertIn("Japanese", sent[0]["content"][1]["text"])
        self.assertEqual(sent[0]["content"][0], image)
        self.assertEqual(messages[0]["content"][1]["text"], "これは何ですか")

    def test_back_to_english_after_another_language(self):
        messages = [{"role": "user", "content": "これは何ですか"}, {"role": "assistant", "content": "これは絵です。"},
                    {"role": "user", "content": "And this?"}]
        self.assertIn("English", ask_for_language(messages, "en")[-1]["content"])

    def test_unknown_language(self):
        messages = [{"role": "user", "content": "x"}]
        self.assertIs(ask_for_language(messages, "xx"), messages)


class SpokenLanguageTests(unittest.TestCase):
    """The voice follows what the answer is written in, whatever was asked."""

    @staticmethod
    def controller(language, supported=("en", "es", "ja", "fr")):
        import ast
        tree = ast.parse((UI / "flask_app.py").read_text(encoding="utf-8"))
        cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "TalkController")
        names = ("_language_of", "set_language")
        body = [n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name in names]
        assert len(body) == len(names)
        scope = {"detect_language": detect_language}
        exec(compile(ast.Module(body=body, type_ignores=[]), "flask_app.py", "exec"), scope)
        ctrl = types.SimpleNamespace(supported_langs=list(supported))
        for name in names:
            setattr(ctrl, name, types.MethodType(scope[name], ctrl))
        ctrl.set_language(language)
        return ctrl

    def test_english_answer_to_a_japanese_question_gets_the_english_voice(self):
        ctrl = self.controller("ja")
        self.assertEqual(ctrl._language_of("The image shows a workstation or office setup."), "en")
        self.assertEqual(ctrl._language_of("Office chairs."), "en")

    def test_answer_in_the_language_of_the_question(self):
        ctrl = self.controller("ja")
        self.assertEqual(ctrl._language_of("この画像は、男性がテーブルに座っています。"), "ja")

    def test_single_foreign_words_keep_the_voice(self):
        ctrl = self.controller("en")
        for text in ("Die,", "Ciao!", "Paris.", "2.5"):
            self.assertEqual(ctrl._language_of(text), "en")

    def test_no_voice_for_the_answer(self):
        ctrl = self.controller("en")
        self.assertEqual(ctrl._language_of("นี่คือภาพวาด"), "xx")
        self.assertEqual(ctrl._language_of("This is a painting of a house."), "en")


if __name__ == "__main__":
    unittest.main()
