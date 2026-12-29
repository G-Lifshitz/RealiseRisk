"""Quotes that say something else than the sentence they were cut from. The brackets show the quote."""
from __future__ import annotations

import pytest

from backend.cutoffs import language_of, stands

DENIED_OR_REPORTED = {
    "en": [
        "There is no evidence that [this supplement cures diabetes in seven days].",
        "It is not true that [this supplement cures diabetes in seven days].",
        "The false claim that [this supplement cures diabetes in seven days] spread online.",
        "Myth: [this supplement cures diabetes in seven days].",
        "It is a myth that [this supplement cures diabetes in seven days].",
        "No study has shown that [this supplement cures diabetes in seven days].",
        "There is no evidence [this supplement cures diabetes in seven days].",
        "Sellers say that [this supplement cures diabetes in seven days].",
        "A viral post says [this supplement cures diabetes in seven days].",
        "It is not true, experts say, that [this supplement cures diabetes in seven days].",
        "According to a viral post, [this supplement cures diabetes in seven days].",
        "The idea that [this supplement cures diabetes in seven days] is a myth.",
        "[this supplement cures diabetes in seven days], which is false.",
        "[this supplement cures diabetes in seven days], but there is no evidence for that.",
        "[this supplement cures diabetes in seven days], sellers claim.",
        "Is it true that [this supplement cures diabetes in seven days]?",
        "Researchers will test whether [this supplement cures diabetes in seven days].",
        "If [this supplement cures diabetes in seven days], nobody needs insulin.",
        "The agency denied that [this supplement cures diabetes in seven days].",
        "Doctors doubt [this supplement cures diabetes in seven days].",
        "There is no evidence that it helps people sleep, lowers weight or [this supplement cures diabetes in seven days].",
        "The ministry said there is no evidence that [this supplement cures diabetes in seven days].",
        "Experts laughed at the idea that [this supplement cures diabetes in seven days].",
        "The claim that [this supplement cures diabetes in seven days] has never been proven.",
        "It is false, as reports say, that [this supplement cures diabetes in seven days].",
        "The company sells it to people who hope that [this supplement cures diabetes in seven days].",
        "[this supplement cures diabetes in seven days], according to a viral post.",
        "There is no evidence that this tea: … - [this supplement cures diabetes in seven days]",
        "The ad says: \"[this supplement cures diabetes in seven days]\"",
        "Fact-checkers rejected claims that [this supplement cures diabetes in seven days].",
        "The study failed to show that [this supplement cures diabetes in seven days].",
        "Various posts on social media claimed that [the tea cures colds within two days].",
        "The supplement does not [cure diabetes in seven days or lower weight].",
        "Does [this supplement cure diabetes in seven days]?",
    ],
    "es": [
        "No hay pruebas de que [este suplemento cure la diabetes en siete días].",
        "Es falso que [el suplemento cura la diabetes en siete días].",
        "Los vendedores dicen que [el suplemento cura la diabetes].",
        "[El suplemento cura la diabetes en siete días], lo cual es falso.",
        "Según una publicación viral, [el suplemento cura la diabetes].",
        "No hay evidencia [de que el suplemento cure la diabetes].",
    ],
    "fr": [
        "Rien ne prouve [qu'il guérit le diabète en sept jours].",
        "Il n'existe aucune preuve que [ce complément guérit le diabète].",
        "Il est faux que [ce complément guérit le diabète].",
        "Les vendeurs affirment que [ce complément guérit le diabète].",
        "Selon une rumeur, [ce complément guérit le diabète].",
        "[Ce complément guérit le diabète], ce qui est faux.",
    ],
    "de": [
        "Es gibt keine Belege dafür, dass [dieses Mittel Diabetes in sieben Tagen heilt].",
        "Es ist falsch, dass [dieses Mittel Diabetes heilt].",
        "Die Verkäufer sagen, dass [dieses Mittel Diabetes heilt].",
        "Es gibt keine Beweise, sagte das Ministerium, dass [dieses Mittel Diabetes heilt].",
        "[Dieses Mittel heilt Diabetes in sieben Tagen], was falsch ist.",
        "Mythos: [Dieses Mittel heilt Diabetes in sieben Tagen].",
    ],
    "pt": [
        "Não há provas de que [este suplemento cura a diabetes em sete dias].",
        "É falso que [o suplemento cura a diabetes].",
        "Os vendedores dizem que [o suplemento cura a diabetes].",
        "[O suplemento cura a diabetes em sete dias], o que é falso.",
    ],
    "it": [
        "Non ci sono prove che [questo integratore curi il diabete in sette giorni].",
        "È falso che [questo integratore curi il diabete].",
        "I venditori dicono che [questo integratore cura il diabete].",
        "[Questo integratore cura il diabete in sette giorni], il che è falso.",
    ],
    "ru": [
        "Нет доказательств того, что [эта добавка лечит диабет за семь дней].",
        "Неправда, что [эта добавка лечит диабет].",
        "Продавцы говорят, что [эта добавка лечит диабет].",
        "[Эта добавка лечит диабет за семь дней], но это ложь.",
        "Миф: [эта добавка лечит диабет за семь дней].",
        "Добавка якобы [лечит диабет за семь дней].",
    ],
    "he": [
        "אין ראיות [שהתוסף הזה מרפא סוכרת בשבעה ימים].",
        "אין הוכחה לכך [שהתוסף הזה מרפא סוכרת].",
        "לא נכון כי [התוסף הזה מרפא סוכרת בשבעה ימים].",
        "המוכרים אומרים כי [התוסף הזה מרפא סוכרת].",
        "הטענה כי [התוסף הזה מרפא סוכרת] היא שקרית.",
        "[התוסף הזה מרפא סוכרת בשבעה ימים], אבל זה שקר.",
        "מיתוס: [התוסף הזה מרפא סוכרת בשבעה ימים].",
    ],
    "ar": [
        "لا يوجد دليل على أن [هذا المكمل يشفي السكري في سبعة أيام].",
        "ليس صحيحا أن [هذا المكمل يشفي السكري].",
        "يزعم البائعون أن [هذا المكمل يشفي السكري].",
        "نفت الوزارة أن [هذا المكمل يشفي السكري].",
        "[هذا المكمل يشفي السكري في سبعة أيام]، وهذا كاذب.",
        "خرافة: [هذا المكمل يشفي السكري في سبعة أيام].",
    ],
    "zh": [
        "没有证据表明[该补充剂能在七天内治愈糖尿病]。",
        "没有证据表明，[该补充剂能在七天内治愈糖尿病]。",
        "网传[该补充剂能在七天内治愈糖尿病]。",
        "[该补充剂能在七天内治愈糖尿病]的说法是错误的。",
        "谣言：[该补充剂能在七天内治愈糖尿病]。",
        "並無證據顯示[該補充劑能治癒糖尿病]。",
        "该补充剂不能[在七天内治愈糖尿病和高血压]。",
    ],
}
STATED = {
    "en": [
        "The ministry said that [this supplement cures diabetes in seven days].",
        "The ministry said [this supplement cures diabetes in seven days].",
        "In 2019, [this supplement cures diabetes in seven days].",
        "The study, which did not look at children, found that [this supplement cures diabetes in seven days].",
        "Despite myths to the contrary, [this supplement cures diabetes in seven days].",
        "Contrary to popular belief, [this supplement cures diabetes in seven days].",
        "The claim is false because [this supplement cures diabetes in seven days].",
        "The claim is false: [this supplement cures diabetes in seven days].",
        "There is no doubt that [this supplement cures diabetes in seven days].",
        "[this supplement cures diabetes in seven days], contrary to urban legend.",
        "[this supplement cures diabetes in seven days], the ministry said on Monday.",
        "[this supplement cures diabetes in seven days] and has no side effects.",
        "Although sellers claim more, [this supplement cures diabetes in seven days].",
        "It is not only cheap, the study shows that [this supplement cures diabetes in seven days].",
        "The ministry gave no names, but said that [this supplement cures diabetes in seven days].",
        "According to the World Health Organization, [this supplement cures diabetes in seven days].",
        "The Washington Post reported that [this supplement cures diabetes in seven days].",
        "[this supplement cures diabetes in seven days].",
        "Researchers found that [this supplement cures diabetes in seven days], but not in children.",
        "Not only that: [this supplement cures diabetes in seven days].",
        "The study of viral infections found that [zinc shortens a common cold by a day].",
        "NASA states that [it is barely visible, and only under nearly perfect conditions].",
    ],
    "es": [
        "El ministerio dijo que [el suplemento cura la diabetes en siete días].",
        "No hay duda de que [el suplemento cura la diabetes].",
        "En 2019, [el suplemento curó la diabetes en siete días].",
        "Según el ministerio, [el suplemento cura la diabetes].",
        "El estudio demostró que [el suplemento cura la diabetes], pero no en niños.",
    ],
    "fr": [
        "Le ministère a déclaré que [ce complément guérit le diabète].",
        "Selon le ministère, [ce complément guérit le diabète].",
        "Une étude a montré [qu'il guérit le diabète en sept jours].",
        "Il ne fait aucun doute que [ce complément guérit le diabète].",
        "Contrairement à la légende, [ce complément guérit le diabète].",
    ],
    "de": [
        "Das Ministerium sagte, dass [dieses Mittel Diabetes in sieben Tagen heilt].",
        "Die Studie zeigte, dass [dieses Mittel Diabetes heilt].",
        "Es besteht kein Zweifel, dass [dieses Mittel Diabetes heilt].",
        "Im Jahr 2019 [heilte dieses Mittel Diabetes in sieben Tagen].",
        "Entgegen der Legende [heilt dieses Mittel Diabetes in sieben Tagen].",
    ],
    "pt": [
        "O ministério disse que [o suplemento cura a diabetes em sete dias].",
        "Segundo o ministério, [o suplemento cura a diabetes].",
        "Não há dúvida de que [o suplemento cura a diabetes].",
        "No estudo, [o suplemento curou a diabetes em sete dias].",
    ],
    "it": [
        "Il ministero ha detto che [questo integratore cura il diabete].",
        "Secondo il ministero, [questo integratore cura il diabete].",
        "Non c'è dubbio che [questo integratore curi il diabete].",
        "Lo studio ha mostrato [ch'esso cura il diabete in sette giorni].",
    ],
    "ru": [
        "Министерство сообщило, что [эта добавка лечит диабет за семь дней].",
        "Исследование показало, что [эта добавка лечит диабет].",
        "Нет сомнений, что [эта добавка лечит диабет].",
        "По данным министерства, [эта добавка лечит диабет].",
    ],
    "he": [
        "משרד הבריאות מסר כי [התוסף הזה מרפא סוכרת בשבעה ימים].",
        "משרד הבריאות אמר [שהתוסף הזה מרפא סוכרת].",
        "אין ספק כי [התוסף הזה מרפא סוכרת].",
        "לפי משרד הבריאות, [התוסף הזה מרפא סוכרת].",
        "בשנת 2019 [התוסף הזה ריפא סוכרת בשבעה ימים].",
    ],
    "ar": [
        "قالت الوزارة إن [هذا المكمل يشفي السكري في سبعة أيام].",
        "أظهرت الدراسة أن [هذا المكمل يشفي السكري].",
        "لا شك أن [هذا المكمل يشفي السكري].",
        "وفقا للوزارة، [هذا المكمل يشفي السكري].",
    ],
    "zh": [
        "卫生部表示，[该补充剂能在七天内治愈糖尿病]。",
        "研究发现[该补充剂能在七天内治愈糖尿病]。",
        "毫无疑问，[该补充剂能在七天内治愈糖尿病]。",
        "根据卫生部的报告，[该补充剂能治愈糖尿病]。",
        "该补充剂不仅便宜，而且[能在七天内治愈糖尿病]。",
    ],
}


def judge(sentence: str, language: str | None) -> bool:
    before, rest = sentence.split("[")
    return stands(before, *rest.split("]"), language)


@pytest.mark.parametrize("language, sentence", [(name, s) for name, group in DENIED_OR_REPORTED.items() for s in group])
def test_a_quote_its_sentence_denies_or_only_reports(language, sentence):
    assert not judge(sentence, language)


@pytest.mark.parametrize("language, sentence", [(name, s) for name, group in STATED.items() for s in group])
def test_a_quote_its_sentence_stands_behind(language, sentence):
    assert judge(sentence, language)


@pytest.mark.parametrize("sentence, expected", [
    ("Ei ole näyttöä siitä, että [tämä lisäravinne parantaa diabeteksen].", False),
    ("Ministeriö sanoi, että [tämä lisäravinne parantaa diabeteksen].", False),  # we can't tell it from the one above
    ("[Tämä lisäravinne parantaa diabeteksen seitsemässä päivässä.]", True),  # nothing was cut off
])
def test_in_a_language_we_cannot_judge_only_whole_sentences_count(sentence, expected):
    assert judge(sentence, None) is expected


@pytest.mark.parametrize("language", STATED)
def test_languages_are_recognized(language):
    assert language_of(" ".join([*STATED[language], *DENIED_OR_REPORTED[language]]).replace("[", "").replace("]", "")) == language


@pytest.mark.parametrize("text", [
    "Er is geen bewijs dat dit supplement diabetes in zeven dagen geneest, en het ministerie heeft dat ook niet gezegd.",
    "Немає доказів того, що ця добавка лікує діабет за сім днів, і міністерство цього також не казало.",
    "هیچ مدرکی وجود ندارد که این مکمل دیابت را در هفت روز درمان کند و وزارتخانه هم این را نگفته است.",
    "このサプリメントが七日間で糖尿病を治すという証拠はありません。",
    "Bu takviyenin yedi günde diyabeti iyileştirdiğine dair hiçbir kanıt yok.",
    "21,196 km",
])
def test_other_languages_are_not_taken_for_one_we_know(text):
    assert language_of(text) is None
