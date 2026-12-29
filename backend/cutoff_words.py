"""Words that show whether a sentence stands behind a part of it, for cutoffs.py."""
from __future__ import annotations

from typing import Dict

# In every list: "word*" also matches longer words. Accents and capitals don't matter.
#   no       turns a sentence around
#   denies   says that something is not so
#   reports  passes something on without standing behind it
#   vouches  stands behind what follows
#   that     starts what is said, denied or reported
#   if       leaves what follows open
#   but      starts a new thought, which the words before it don't change
#   unlike   rejects something else, so "contrary to a myth" speaks for the quote
#   sure     looks like a denial and isn't
#   proof    with "no" shortly before it, denies what was said earlier in the sentence
#   common   the most common words, to recognize the language
WORDS: Dict[str, Dict[str, str]] = {
    "en": {
        "no": (
            "no, not, never, none, nobody, nothing, neither, nor, cannot, hardly, without evidence, without proof, "
            "*n't"
        ),
        "denies": (
            "false*, untrue, myth*, hoax*, fake*, debunk*, misconception*, misleading*, mistaken*, incorrect*, "
            "wrong*, deny, denies, denied, denying, denial*, doubt*, reject*, refut*, dismiss*, disput*, disprov*, "
            "disproof, rebut*, baseless, unfounded, unproven, unproved, unsubstantiated, unsupported, unverified, "
            "unconfirmed, unclear, unlikely, impossible, fail to, fails to, failed to, lack of, lacks, lacked, little "
            "evidence, little proof, scant evidence, contradict*, nonsense, bogus"
        ),
        "reports": (
            "claim*, alleg*, suppos*, purport*, rumor*, rumour*, viral post*, viral video*, viral message*, viral "
            "image*, viral photo*, viral story, went viral, so-called, said to, legend*, hearsay, conspiracy, some "
            "say, people say, many say, they say, some believe, people believe, many believe, belief, promis*, "
            "pretend*, ad, ads, advert*, seller*, salesm*, influencer*, posts, a post, social media, facebook post*, "
            "facebook user*, tiktok*, on facebook, on twitter, on instagram, on x, on telegram, on whatsapp, whatsapp "
            "message*, chain message*"
        ),
        "vouches": (
            "said, say, says, saying, find, finds, found, finding*, show, shows, showed, shown, showing, confirm*, "
            "report*, announc*, state, states, stated, stating, conclu*, according, estimat*, warn*, note, notes, "
            "noted, noting, explain*, write, writes, wrote, written, told, tell, tells, know, knows, known, knew, "
            "prove, proves, proved, proven, reveal*, determin*, agree*, establish*, evidence, proof, fact, "
            "demonstrat*, indicat*, suggest*, recogni*, add, adds, added, observ*, discover*, acknowledg*, admit*, "
            "stress*, emphasi*, record*, calculat*, declar*, rule, rules, ruled, mean, means, meant, meaning, "
            "recommend*, remark*, consensus, point out, points out, pointed out"
        ),
        "that": "that",
        "if": "if, whether",
        "but": "but, however, although, though, while, whereas, because, since, as, yet",
        "unlike": (
            "contrary, despite, in spite, unlike, otherwise, opposite, debunking, dispel*, disproving, refuting"
        ),
        "sure": (
            "no doubt, without doubt, without a doubt, no question, not only, not just, no wonder, no surprise, not "
            "surprising*, not deny, cannot deny, not dispute, not disputed, not doubt, undisputed, not a myth, not "
            "false, not wrong, no exaggeration, no secret"
        ),
        "proof": (
            "evidence, proof, prove, proven, proved, true, shown, confirmed, support*, correct, basis, verified, the "
            "case, happen*"
        ),
        "common": (
            "the, of, and, to, in, is, that, for, it, was, on, are, with, as, by, this, be, from, at, or, an, not, "
            "have, has, which"
        ),
    },
    "es": {
        "no": (
            "no, nunca, jamás, ningún, ninguna, ninguno, nadie, nada, ni, tampoco, sin pruebas, sin evidencia*"
        ),
        "denies": (
            "fals*, mito*, bulo*, mentira*, engaño*, desmient*, desmint*, desment*, nieg*, neg*, rechaz*, refut*, "
            "erróne*, equivocad*, incorrect*, engaños*, infundad*, descart*, dud*, improbable*, imposible*, falta de, "
            "carece*, desinformación, contradic*"
        ),
        "reports": (
            "supuest*, presunt*, rumor*, publicación viral, video viral, vídeo viral, mensaje viral, se hizo viral, "
            "leyenda*, según dicen, se dice, dicen que, alega*, afirman algunos, algunos creen, muchos creen, "
            "creencia*, promet*, asegura el anuncio, anuncio*, vendedor*, publicidad, redes sociales, publicaciones, "
            "usuarios de, en facebook, en whatsapp, en tiktok, afirmación, afirmaciones, conspira*"
        ),
        "vouches": (
            "dijo, dice, dicen, dijeron, dicho, afirm*, señal*, inform*, confirm*, anunci*, muestra*, mostr*, "
            "demostr*, demuestr*, conclu*, encontr*, según, explic*, declar*, advirt*, adviert*, indic*, revel*, "
            "estim*, calcul*, sostien*, prueba*, evidencia*, hecho, sab*, asegur*, establec*, reconoc*, determin*, "
            "sugier*, escrib*, añad*, agreg*, precis*, destac*, descubri*"
        ),
        "that": "que",
        "if": "si",
        "but": "pero, sino, aunque, porque, mientras, sin embargo, ya que, pues",
        "unlike": "contrario, contrariamente, pese, a pesar, a diferencia, desmintiendo, refutando",
        "sure": (
            "sin duda, no hay duda*, no cabe duda*, no solo, no sólo, no solamente, no es un mito, no es falso, no "
            "negó, no niega*, no es de extrañar"
        ),
        "proof": (
            "prueba*, evidencia*, cierto, cierta, verdad, demostrad*, probad*, confirmad*, fundamento*, base"
        ),
        "common": (
            "de, la, que, el, en, y, los, del, se, las, por, un, para, con, una, su, al, es, lo, como, más, fue, "
            "entre, no, ha, este, esta, sus, o, son"
        ),
    },
    "fr": {
        "no": "ne, n, pas, jamais, aucun*, rien, nul, nulle, personne, ni, non, sans preuve*",
        "denies": (
            "faux, fausse*, mythe*, canular*, mensonge*, infox, intox, démen*, nie, nient, nié, niait, niaient, nier, "
            "rejet*, réfut*, erroné*, incorrect*, trompeu*, infondé*, dout*, contest*, improbable*, impossible*, "
            "manque de, idée reçue, idées reçues, contredi*"
        ),
        "reports": (
            "prétend*, prétendu*, rumeur*, publication virale, vidéo virale, message viral, devenu* viral*, supposé*, "
            "soi-disant, légende*, présumé*, on dit, certains disent, certains croient, beaucoup croient, croyance*, "
            "promet*, publicité*, vendeur*, vendeuse*, réseaux sociaux, publications, internautes, sur facebook, sur "
            "whatsapp, sur tiktok, allégu*, allégation*, affirmation*, complot*"
        ),
        "vouches": (
            "dit, disent, déclar*, affirme, affirment, affirmé, affirmait, montr*, démontr*, confirm*, annonc*, "
            "conclu*, trouvé*, selon, expliqu*, indiqu*, révèl*, révél*, estim*, avert*, précis*, preuve*, prouv*, "
            "fait, sait, savons, savent, constat*, établi*, rappel*, rapport*, inform*, soulign*, reconn*, détermin*, "
            "suggèr*, suggér*, écri*, ajout*, not*, signal*, observ*, découv*, assur*"
        ),
        "that": "que, qu",
        "if": "si, s'il, s'ils",
        "but": (
            "mais, cependant, toutefois, bien que, quoique, car, parce que, puisque, puisqu, alors que, tandis que, "
            "pourtant, or"
        ),
        "unlike": "contrairement, malgré, en dépit, à l'inverse, réfutant, démentant",
        "sure": (
            "sans doute, ne fait aucun doute, ne fait pas de doute, sans aucun doute, nul doute, aucun doute, pas de "
            "doute, pas seulement, non seulement, pas un mythe, pas faux, ne nie pas, n'est pas étonnant, pas "
            "surprenant"
        ),
        "proof": "preuve*, prouvé*, vrai*, exact*, démontré*, confirmé*, fondé*, avéré*, établi*",
        "common": (
            "de, la, le, et, les, des, en, un, du, une, que, est, pour, qui, dans, par, plus, au, sur, ne, se, il, "
            "sont, avec, d, l"
        ),
    },
    "de": {
        "no": "nicht, kein*, nie, niemals, niemand, nichts, weder, ohne beweis*, ohne beleg*",
        "denies": (
            "falsch*, mythos, mythen, irrtum, irrtümlich*, irrig*, lüge*, fake*, bestreit*, bestritt*, bestritten, "
            "dementier*, widerleg*, leugne*, zweifel*, bezweifel*, zurückgewiesen, wies zurück, weist zurück, weisen "
            "zurück, unwahr*, unbelegt*, unbewiesen*, unbegründet*, haltlos*, irreführend*, unklar*, "
            "unwahrscheinlich*, unmöglich*, mangel an, verneint*, widersprech*, widersprich*, widersprach*, "
            "falschbehauptung*, falschmeldung*"
        ),
        "reports": (
            "behaupt*, angeblich*, gerücht*, virale* beitrag, virale* video*, virale* post*, ging viral, "
            "vermeintlich*, sogenannt*, mutmaßlich*, legende*, manche sagen, viele glauben, manche glauben, glaube, "
            "versprech*, versprich*, verspricht, werbung, anzeige*, verkäufer*, in sozialen medien, in sozialen "
            "netzwerken, beiträge, nutzer, auf facebook, auf whatsapp, auf tiktok, verschwörung*, soll, sollen"
        ),
        "vouches": (
            "sagt*, gesagt, erklär*, zeig*, bestätig*, berichte*, teilte*, mitgeteilt, laut, fand, fanden, gefunden, "
            "ergab*, ergeben, ergibt, schreib*, schrieb*, beleg*, beweis*, bewies*, bewiesen, bekannt, betont*, "
            "warnt*, gewarnt, schätzt*, stellt* fest, festgestellt, tatsache, weiß, wissen, fest, ergebnis*, "
            "geschätzt, gilt, angaben, daran, wusste*, kündigt*, angekündigt, hinweis*, darauf hin, schluss, heißt, "
            "hieß, nachgewiesen, nachweis*, gab*, gibt*, räumt*"
        ),
        "that": "dass, daß",
        "if": "ob, wenn, falls",
        "but": "aber, jedoch, sondern, obwohl, weil, während, doch, denn, allerdings",
        "unlike": "entgegen, trotz, anders als, im gegensatz, im widerspruch",
        "sure": (
            "kein zweifel, keinen zweifel, keine zweifel, zweifellos, ohne zweifel, zweifelsfrei, nicht nur, kein "
            "mythos, nicht falsch, unbestritten, nicht überraschend, kein wunder, kein geheimnis"
        ),
        "proof": (
            "beweis*, beleg*, wahr, richtig, bewiesen, bestätigt, belegt, nachgewiesen, erwiesen, zutreffend, der "
            "fall, stimmt"
        ),
        "common": (
            "der, die, und, in, den, von, zu, das, mit, sich, des, auf, für, ist, im, dem, nicht, ein, eine, als, "
            "auch, es, an, werden, wurde, bei, dass, diese, dieses, dieser, sind, war, oder, nach, hat"
        ),
    },
    "pt": {
        "no": (
            "não, nunca, jamais, nenhum, nenhuma, ninguém, nada, nem, tampouco, sem provas, sem evidência*"
        ),
        "denies": (
            "fals*, mito*, boato*, mentira*, desment*, desmint*, nega, negam, negou, negaram, negar, rejeit*, refut*, "
            "errad*, errône*, incorret*, engano*, engana*, infundad*, descart*, duvid*, improváve*, improvável, "
            "impossíve*, falta de, carece*, desinformação, contradi*, contest*"
        ),
        "reports": (
            "suposta*, suposto*, rumor*, publicação viral, vídeo viral, mensagem viral, viraliz*, lenda*, dizem que, "
            "alega*, diz-se, alguns acreditam, muitos acreditam, crença*, promet*, anúncio publicitário, publicidade, "
            "propaganda*, vendedor*, redes sociais, publicações, postagens, usuários do, no facebook, no whatsapp, no "
            "tiktok, afirmação, afirmações, alegação, alegações, conspira*"
        ),
        "vouches": (
            "disse*, diz, dizem, dito, afirm*, inform*, confirm*, anunci*, mostr*, demonstr*, conclu*, encontr*, "
            "segundo, explic*, declar*, advert*, indic*, revel*, estim*, calcul*, prova*, evidência*, fato, sabe*, "
            "assegur*, estabelec*, reconhec*, determin*, suger*, escrev*, acrescent*, apont*, ressalt*, destac*, "
            "descobri*, relat*"
        ),
        "that": "que",
        "if": "se",
        "but": "mas, porém, embora, porque, enquanto, no entanto, contudo, já que, pois, entretanto",
        "unlike": "contrário, contrariamente, apesar, ao contrário, diferentemente, desmentindo, refutando",
        "sure": (
            "sem dúvida*, não há dúvida*, não só, não apenas, não somente, não é um mito, não é falso, não negou, não "
            "nega"
        ),
        "proof": (
            "prova*, evidência*, verdade*, comprovad*, provad*, demonstrad*, confirmad*, fundamento*, base"
        ),
        "common": (
            "de, a, que, o, e, do, da, em, um, para, com, não, uma, os, no, se, na, por, mais, as, dos, como, foi, "
            "ao, das, são"
        ),
    },
    "it": {
        "no": "non, mai, nessun*, niente, nulla, né, neppure, neanche, senza prove, senza evidenz*",
        "denies": (
            "fals*, mito, miti, bufal*, bugi*, smenti*, nega, negano, negato, negò, negava, negare, respin*, confut*, "
            "errat*, erroneo, erronea, sbagliat*, scorrett*, ingannevol*, infondat*, dubbi*, dubita*, improbabil*, "
            "impossibil*, mancanza di, manca*, contraddi*, contest*, luogo comune"
        ),
        "reports": (
            "presunt*, sedicente, dicerie, diceria, post viral*, video viral*, messaggio virale, diventat* viral*, "
            "leggend*, si dice, alcuni credono, molti credono, credenz*, promett*, pubblicità, venditor*, social "
            "media, sui social, post, utenti, su facebook, su whatsapp, su tiktok, affermazione, affermazioni, "
            "asserit*, complott*, pretend*"
        ),
        "vouches": (
            "detto, dice, dicono, disse, dichiar*, afferm*, inform*, conferm*, annunci*, mostra*, dimostr*, conclu*, "
            "trovat*, secondo, spieg*, avvert*, indic*, rivel*, stim*, calcol*, prova, prove, provat*, evidenz*, "
            "fatto, sa, sappiamo, noto, assicur*, stabil*, riconosc*, riconosciut*, determin*, suggeri*, scriv*, "
            "scritt*, aggiun*, sottoline*, precis*, scoper*, riport*, risult*"
        ),
        "that": "che, ch",
        "if": "se",
        "but": "ma, però, sebbene, benché, perché, mentre, tuttavia, poiché, anche se, anziché",
        "unlike": "contrario, contrariamente, nonostante, malgrado, a differenza, smentendo, confutando",
        "sure": (
            "senza dubbio, non c'è dubbio, nessun dubbio, non solo, non soltanto, non è un mito, non è falso, non "
            "sorprende, indubbiamente"
        ),
        "proof": (
            "prova, prove, evidenz*, vero, vera, verità, dimostrat*, provat*, confermat*, fondament*, il caso"
        ),
        "common": (
            "di, e, il, la, che, in, a, un, per, del, è, con, non, una, i, della, le, si, da, dal, al, nel, sono, "
            "come, più, gli, alla"
        ),
    },
    "ru": {
        "no": (
            "не, нет, ни, никогда, никто, ничто, ничего, никак*, без доказательств, отсутств*, нельзя, невозможно"
        ),
        "denies": (
            "ложь, ложн*, миф*, фейк*, фальшив*, опроверг*, опровер*, отриц*, отверг*, отвергл*, неправд*, невер*, "
            "ошибочн*, заблуждени*, сомнева*, сомнени*, сомнительн*, недостоверн*, необоснованн*, недоказан*, "
            "неподтвержд*, маловероятн*, неясно, вымысел, выдумк*, противореч*, оспарива*, оспорил*"
        ),
        "reports": (
            "якобы, утвержда*, слух*, вирусн* видео, вирусн* пост*, вирусн* сообщени*, предполагаем*, так называем*, "
            "легенд*, говорят, многие верят, некоторые считают, поверь*, обеща*, реклам*, продавц*, продавец, в "
            "соцсетях, в социальных сетях, пользовател*, будто, мол, дескать, заговор*, утверждени*"
        ),
        "vouches": (
            "сказа*, говорит*, говорил*, сообщ*, заяви*, заявл*, показа*, показыва*, подтверди*, подтвержда*, "
            "подтвержден*, доказа*, доказыва*, установи*, установл*, выясни*, обнаруж*, объясни*, объясня*, отмети*, "
            "отмеча*, объяви*, известн*, согласно, вывод*, факт*, предупре*, оцени*, пиш*, писа*, написа*, уточни*, "
            "добави*, указа*, указыва*, призна*, следует, значит, означа*, знае*, зна*, отмечен*, консенсус*, "
            "рассказа*, напомни*, подчеркн*"
        ),
        "that": "что",
        "if": "если, ли",
        "but": "но, однако, хотя, потому что, так как, поскольку, зато",
        "unlike": "вопреки, несмотря, в отличие, напротив, опровергая",
        "sure": (
            "нет сомнени*, не вызывает сомнени*, без сомнени*, несомненно, не только, не миф, неудивительно, не "
            "удивительно, не секрет, не отрица*"
        ),
        "proof": "доказательств*, доказан*, правд*, подтвержден*, подтверждени*, верн*, так, соответств*",
        "common": (
            "и, в, не, на, что, с, по, как, из, к, это, от, для, был, его, а, у, но, также, было, или, при, были, до, "
            "том, же, о"
        ),
    },
    "he": {
        "no": (
            "לא, אין, אינו, אינה, אינם, אינן, איננו, איננה, מעולם, טרם, ללא הוכחה, ללא הוכחות, בלי הוכחה, אף"
        ),
        "denies": (
            "שקר*, שקרי*, מיתוס*, הכחיש*, הכחשה, מכחיש*, הפריך, הפריכה, הפריכו, מפריך, מפריכה, מפריכים, הופרך, "
            "הופרכה, שגוי*, שגויה, מוטעה, מוטעית, מטעה, מטעות, דחה, דחתה, דחו, דוחה, דוחים, פייק, כוזב*, כזב, ספק, "
            "בספק, מפקפק*, מופרך, מופרכת, חסר בסיס, חסרת בסיס, חסרות בסיס, בלתי אפשרי, היעדר, העדר, המצאה, סותר*, "
            "תרמית, מתיחה"
        ),
        "reports": (
            "טוען, טוענת, טוענים, טוענות, טען, טענה, טענו, טענות, הטענה, לטענת, כביכול, לכאורה, שמועה, שמועות, סרטון "
            "ויראלי, הפך לויראלי, הפכה לויראלית, אגדה, אומרים, יש הסבורים, רבים מאמינים, אמונה, מבטיח*, הבטיח*, "
            "פרסומת, פרסומות, מודעה, מודעות, מוכר, מוכרים, המוכרים, ברשתות החברתיות, רשתות חברתיות, פוסט, פוסטים, "
            "גולשים, בפייסבוק, בוואטסאפ, בטיקטוק, קונספירציה, כאילו"
        ),
        "vouches": (
            "אמר, אמרה, אמרו, אומר, אומרת, נאמר, נמסר, מסר, מסרה, מסרו, הודיע*, מודיע*, הראה, הראתה, הראו, מראה, "
            "מראים, מראות, מצא, מצאה, מצאו, נמצא, אישר*, מאשר*, אושר, דיווח*, מדווח*, דווח, לדברי, לפי, על פי, "
            "הסביר*, מסביר*, קבע*, קובע*, נקבע, הצהיר*, הזהיר*, מזהיר*, ציין, ציינה, ציינו, הוכיח*, מוכיח*, הוכח, "
            "ראיות, הוכחה, הוכחות, עובדה, ידוע, גילה, גילתה, גילו, העריך, העריכה, העריכו, כתב, כתבה, כתבו, הוסיף*, "
            "הבהיר*, הדגיש*, מעיד*, מצביע*, הסיק*, עולה, צוין, פורסם, מסקנה"
        ),
        "that": "כי, ש",
        "if": "אם, האם",
        "but": "אבל, אך, אולם, אף על פי, למרות ש*, מכיוון, משום, מפני, ואילו, אלא",
        "unlike": "בניגוד, למרות, חרף, להבדיל, בשונה",
        "sure": "אין ספק, ללא ספק, בלי ספק, לא רק, אין פלא, לא מיתוס, לא מפתיע, אין עוררין",
        "proof": "הוכחה, הוכחות, ראיה, ראיות, נכון, נכונה, אמת, הוכח, הוכחו, אושר, בסיס, אומת*, מדויק*",
        "common": (
            "של, על, את, לא, הוא, היא, עם, כי, גם, או, זה, היה, אל, בין, יותר, הם, כל, זו, אשר, היתה, הייתה, לאחר, "
            "אך, אם, רק"
        ),
    },
    "ar": {
        "no": (
            "لا, لم, لن, ليس, ليست, ليسوا, عدم, أي دليل, دون دليل, بلا دليل, بدون دليل, أبدا, ما من, لا يوجد, انعدام"
        ),
        "denies": (
            "كاذب*, كذب*, خرافة, خرافات, أسطورة, أساطير, شائعة كاذبة, نفى, نفت, نفوا, ينفي, تنفي, ينفون, نفي, مزيف*, "
            "زائف*, خاطئ*, خطأ, مضلل*, باطل*, غير صحيح*, غير مثبت*, غير مؤكد*, غير دقيق*, غير واضح, يشكك*, شكك*, "
            "تشكك, رفض*, يرفض*, ترفض, دحض*, يدحض, تدحض, فند, فندت, يفند, مستحيل*, مستبعد*, يفتقر, تفتقر, يناقض, لا "
            "أساس, وهم, مغلوط*"
        ),
        "reports": (
            "يزعم*, تزعم, زعم*, مزاعم, مزعوم*, ادعى, ادعت, ادعوا, يدعي, تدعي, يدعون, ادعاء*, شائعة, شائعات, إشاعة, "
            "إشاعات, يشاع, يقال, متداول*, يعتقد البعض, يعتقد الكثيرون, البعض يقول, اعتقاد, يعد الإعلان, إعلان تجاري, "
            "دعاية, البائع*, بائع*, مواقع التواصل, وسائل التواصل, منشور*, على فيسبوك, عبر فيسبوك, على واتساب, عبر "
            "واتساب, مؤامرة"
        ),
        "vouches": (
            "قال*, يقول*, تقول, أعلن*, يعلن, تعلن, أكد*, يؤكد*, تؤكد, أظهر*, يظهر, تظهر, أثبت*, يثبت*, تثبت, وجد*, "
            "ذكر*, يذكر, تذكر, أفاد*, تفيد, يفيد, أوضح*, يوضح, توضح, وفقا, وفق, بحسب, حسب, كشف*, يكشف, تكشف, حذر*, "
            "يحذر, تحذر, أشار*, يشير, تشير, دليل, أدلة, حقيقة, صرح*, خلص*, بين*, يبين, تبين, معروف, المعروف, أضاف*, "
            "كتب*, قدر*, اعترف*, أقر*, تأكد, ثبت"
        ),
        "that": "أن, أنه, أنها, أنهم, إن, إنه, إنها, إنهم, بأن, بأنه, بأنها",
        "if": "إذا, ما إذا, هل, لو",
        "but": (
            "لكن, لكنه, لكنها, ولكن, بينما, لأن, لأنه, لأنها, رغم أن, غير أن, إلا أن, إلا أنه, إلا أنها, حيث"
        ),
        "unlike": "خلاف*, عكس, على عكس, رغم, على الرغم, بعكس, نقيض",
        "sure": "لا شك, بلا شك, دون شك, بدون شك, لا ريب, ليس فقط, ليس فحسب, لا عجب, ليس سرا, ليس خرافة",
        "proof": "دليل, أدلة, صحيح*, إثبات, مثبت*, مؤكد*, حقيقي*, أساس, يثبت, تثبت, صحة",
        "common": (
            "في, من, على, إلى, أن, عن, التي, الذي, هذا, هذه, مع, كان, كانت, ما, لا, بين, أو, بعد, كما, قد, ذلك, تم, "
            "خلال, وقد, هو, هي"
        ),
    },
    "zh": {
        "no": (
            "没有, 沒有, 并无, 並無, 尚无, 尚無, 无证据, 無證據, 不是, 并非, 並非, 不能, 不会, 不會, 不可能, 从未, 從未, 从来没, 從來沒, 未能, 未经, 未經, 未曾, 未发现, "
            "未發現, 无法, 無法, 不存在, 缺乏, 毫无, 毫無, 未获, 未獲, 未被, 不足以, 不等于, 不等於"
        ),
        "denies": (
            "虚假, 虛假, 谣言, 謠言, 辟谣, 闢謠, 否认, 否認, 不实, 不實, 错误, 錯誤, 误导, 誤導, 误解, 誤解, 误区, 誤區, 迷思, 骗局, 騙局, 不属实, 不屬實, 不正确, 不正確, "
            "不准确, 不準確, 反驳, 反駁, 驳斥, 駁斥, 质疑, 質疑, 怀疑, 懷疑, 假消息, 伪造, 偽造, 不成立, 无稽, 無稽, 神话, 神話, 不确定, 不確定"
        ),
        "reports": (
            "声称, 聲稱, 宣称, 宣稱, 自称, 自稱, 据说, 據說, 传言, 傳言, 传闻, 傳聞, 传说, 傳說, 所谓, 所謂, 有人说, 有人說, 有人认为, 有人認為, 很多人认为, 很多人相信, "
            "许多人相信, 网传, 網傳, 疯传, 瘋傳, 流传, 流傳, 广告, 廣告, 卖家, 賣家, 网友, 網友, 帖子, 贴文, 貼文, 社交媒体, 社群媒體, 微信群, 朋友圈, 阴谋, 陰謀, 承诺, 承諾, "
            "涉嫌, 号称, 號稱"
        ),
        "vouches": (
            "表示, 表明, 指出, 显示, 顯示, 证实, 證實, 确认, 確認, 发现, 發現, 宣布, 说, 說, 称, 稱, 报告, 報告, 报道, 報道, 根据, 根據, 认为, 認為, 证明, 證明, 警告, "
            "解释, 解釋"
        ),
        "that": "",
        "if": "是否, 如果, 若, 假如",
        "but": "但, 但是, 然而, 不过, 不過, 因为, 因為, 由于, 由於, 却, 卻, 而是",
        "unlike": "相反, 尽管, 儘管, 虽然, 雖然, 不同于, 不同於, 有别于, 有別於",
        "sure": "毫无疑问, 毫無疑問, 无疑, 無疑, 没有疑问, 沒有疑問, 不仅, 不僅, 不但, 不只, 不能否认, 不能否認, 无法否认, 無法否認, 并非谣言",
        "proof": "证据, 證據, 证实, 證實, 证明, 證明, 属实, 屬實, 真的, 事实, 事實, 根据, 根據, 依据, 依據",
        "common": "",
    },
}
# Common words of languages that are easily taken for one of those above, so they are recognized as something else.
OTHERS = (
    "de, het, een, van, en, in, is, dat, op, te, zijn, met, voor, niet, aan, er, die, als, ook, door, bij, wordt",  # Dutch
    "och, i, att, en, som, det, på, är, av, för, med, den, till, har, inte, om, ett, og, af, er, til, ikke, at, de, et",  # Scandinavian
    "și, în, de, la, a, cu, pe, din, care, o, nu, că, este, pentru, mai, un, au, se, al, fost, sau",  # Romanian
    "de, la, el, i, a, en, les, els, que, per, un, una, amb, del, no, és, va, dels, al, es, són, com",  # Catalan
    "і, в, на, що, з, не, до, у, як, та, є, від, за, це, про, для, його, був, також, або, й, але",  # Ukrainian
    "и, на, в, за, от, се, да, е, с, не, са, по, че, като, при, през, това, има, или, до, който, ще",  # Bulgarian, Macedonian
    "и, у, је, да, на, се, за, од, са, су, не, који, као, а, из, то, о, би, што, до, i, u, je, na, od, su, koji, kao, sa",  # Serbian
    "و, در, به, از, که, این, را, با, است, برای, آن, یک, تا, شد, بر, کے, کی, میں, ہے, اور, سے, کا, کو, نے, ہیں",  # Persian, Urdu
)
