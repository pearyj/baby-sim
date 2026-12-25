import type { Question } from '../types/game';

/**
 * Handwritten age-1 questions for the pre-generated families, so the first
 * decision appears instantly instead of after a model call. Used only for the
 * realistic style with no custom request; every later turn is AI-generated.
 *
 * They must fit any family: no partner, gender, or income is assumed.
 * Each option is [text, financeDelta, maritalDelta].
 */
type Starter = { question: string; options: [string, number, number][] };
export type StarterLanguage = 'en' | 'zh' | 'ja' | 'es';

export const STARTER_QUESTIONS: Record<StarterLanguage, Starter[]> = {
  en: [
    { question: '{{name}} has woken up crying four nights in a row, and nobody at home is getting any sleep. What do you do tonight?', options: [
      ['Sit beside the crib and hum until {{name}} drifts off', 0, 0],
      ['Wait a little longer each time before going in', 0, -1],
      ['Bring {{name}} into your own bed', 0, -1],
      ['Pay for a night nanny so everyone can recover', -2, 1]] },
    { question: 'Your parental leave ends next week. Who will look after {{name}} during the day?', options: [
      ['Enroll {{name}} in a well-reviewed daycare', -1, 0],
      ['Ask a grandparent to step in', 0, -1],
      ['Cut your hours and stay home part of the week', -1, 1],
      ['Go back full time and hire a nanny', -2, 0]] },
    { question: '{{name}} has just learned to pull up on the furniture and is reaching for the edge of a wobbly table. You are across the room.', options: [
      ['Rush over and scoop {{name}} up', 0, 0],
      ['Stay close, but let {{name}} try', 0, 0],
      ['Spend the weekend baby-proofing the whole home', -1, 1],
      ['Distract {{name}} with a favorite toy', 0, 0]] },
    { question: 'Dinner again: {{name}} flings the mashed carrots across the kitchen and laughs. What is your next move?', options: [
      ['Laugh along and turn it into a game', 0, 1],
      ['Calmly end the meal and try again later', 0, 0],
      ['Offer the snack you know {{name}} will eat', 0, 0],
      ['Order a subscription of organic baby meals', -1, 0]] },
    { question: '{{name}}’s first birthday is coming up, and relatives are already asking about the plan. How will you celebrate?', options: [
      ['A quiet cake at home, just the family', 0, 1],
      ['A big party with everyone you know', -2, 0],
      ['Start a savings account instead of a party', 1, -1],
      ['A day trip to see the sea for the first time', -1, 1]] },
  ],
  zh: [
    { question: '{{name}}已经连续四个晚上半夜哭醒，全家人都没睡好。今晚你打算怎么办？', options: [
      ['坐在小床边轻声哼歌，直到{{name}}睡着', 0, 0],
      ['每次多等一会儿再进去安抚', 0, -1],
      ['把{{name}}抱到自己的床上一起睡', 0, -1],
      ['请一位夜间育儿嫂，让大家都缓一缓', -2, 1]] },
    { question: '你的育儿假下周就结束了。白天谁来照顾{{name}}？', options: [
      ['送{{name}}去口碑不错的托儿所', -1, 0],
      ['请老人过来帮忙', 0, -1],
      ['减少工作时间，每周在家陪几天', -1, 1],
      ['恢复全职工作，请一位保姆', -2, 0]] },
    { question: '{{name}}刚学会扶着家具站起来，正伸手去够一张摇晃的桌子，而你在房间的另一头。', options: [
      ['立刻冲过去把{{name}}抱起来', 0, 0],
      ['走近守着，但让{{name}}自己试一试', 0, 0],
      ['用整个周末给家里做好安全防护', -1, 1],
      ['拿最喜欢的玩具转移{{name}}的注意力', 0, 0]] },
    { question: '又到了晚饭时间，{{name}}把胡萝卜泥甩得满厨房都是，还咯咯直笑。你怎么做？', options: [
      ['跟着一起笑，把吃饭变成游戏', 0, 1],
      ['平静地结束这一餐，晚点再试', 0, 0],
      ['拿出{{name}}肯定会吃的小零食', 0, 0],
      ['订购有机宝宝辅食套餐', -1, 0]] },
    { question: '{{name}}的周岁生日快到了，亲戚们已经在问怎么安排。你想怎么庆祝？', options: [
      ['在家安安静静吃个蛋糕，只有自家人', 0, 1],
      ['办一场热闹的周岁宴，请所有亲友', -2, 0],
      ['不办了，给孩子开个储蓄账户', 1, -1],
      ['带{{name}}去看人生中的第一次大海', -1, 1]] },
  ],
  ja: [
    { question: '{{name}}が四日続けて夜中に泣いて起き、家じゅうが寝不足です。今夜はどうしますか？', options: [
      ['ベビーベッドのそばで、眠るまで静かに歌う', 0, 0],
      ['様子を見に行くまでの時間を少しずつ延ばす', 0, -1],
      ['自分の布団で{{name}}と一緒に寝る', 0, -1],
      ['夜間のベビーシッターを頼んで、みんなで休む', -2, 1]] },
    { question: '育児休暇が来週で終わります。日中、{{name}}を誰に見てもらいますか？', options: [
      ['評判のよい保育園に預ける', -1, 0],
      ['祖父母に手伝いをお願いする', 0, -1],
      ['勤務時間を減らし、週の何日かは家で過ごす', -1, 1],
      ['フルタイムに復帰し、シッターを雇う', -2, 0]] },
    { question: 'つかまり立ちを覚えた{{name}}が、ぐらつくテーブルの端に手を伸ばしています。あなたは部屋の反対側にいます。', options: [
      ['急いで駆け寄り、抱き上げる', 0, 0],
      ['近くで見守りながら、挑戦させてみる', 0, 0],
      ['週末を使って家じゅうの安全対策をする', -1, 1],
      ['お気に入りのおもちゃで気をそらす', 0, 0]] },
    { question: '夕食の時間、{{name}}がにんじんのペーストを台所じゅうに飛ばして大笑いしています。どうしますか？', options: [
      ['一緒に笑って、遊びに変えてしまう', 0, 1],
      ['落ち着いて食事を終わりにし、後でもう一度試す', 0, 0],
      ['必ず食べてくれるおやつを出す', 0, 0],
      ['オーガニックの離乳食の定期便を頼む', -1, 0]] },
    { question: 'もうすぐ{{name}}の1歳の誕生日。親戚からは早くも予定を聞かれています。どうお祝いしますか？', options: [
      ['家族だけで、家で静かにケーキを囲む', 0, 1],
      ['知り合いみんなを招いて盛大に祝う', -2, 0],
      ['パーティーの代わりに貯金口座を作る', 1, -1],
      ['初めての海を見に、日帰りで出かける', -1, 1]] },
  ],
  es: [
    { question: '{{name}} lleva cuatro noches seguidas despertándose entre llantos y en casa nadie duerme. ¿Qué haces esta noche?', options: [
      ['Te sientas junto a la cuna y tarareas hasta que se duerma', 0, 0],
      ['Esperas un poco más cada vez antes de entrar', 0, -1],
      ['Llevas a {{name}} a dormir a tu cama', 0, -1],
      ['Pagas a una niñera nocturna para que todos descansen', -2, 1]] },
    { question: 'Tu permiso parental termina la próxima semana. ¿Quién cuidará de {{name}} durante el día?', options: [
      ['Una guardería con buenas opiniones', -1, 0],
      ['Pides ayuda a los abuelos', 0, -1],
      ['Reduces tu jornada y te quedas en casa parte de la semana', -1, 1],
      ['Vuelves a tiempo completo y contratas a una niñera', -2, 0]] },
    { question: '{{name}} acaba de aprender a ponerse de pie agarrándose a los muebles e intenta alcanzar una mesa que se tambalea. Tú estás al otro lado de la habitación.', options: [
      ['Corres y levantas a {{name}} en brazos', 0, 0],
      ['Te acercas, pero dejas que lo intente', 0, 0],
      ['Dedicas el fin de semana a hacer segura toda la casa', -1, 1],
      ['Distraes a {{name}} con su juguete favorito', 0, 0]] },
    { question: 'Otra vez la cena: {{name}} lanza el puré de zanahoria por toda la cocina y se ríe. ¿Qué haces?', options: [
      ['Te ríes también y lo conviertes en un juego', 0, 1],
      ['Terminas la comida con calma y lo intentas más tarde', 0, 0],
      ['Le ofreces ese bocado que nunca falla', 0, 0],
      ['Contratas un servicio de comida ecológica para bebés', -1, 0]] },
    { question: 'Se acerca el primer cumpleaños de {{name}} y la familia ya pregunta por los planes. ¿Cómo lo celebras?', options: [
      ['Una tarta tranquila en casa, solo la familia', 0, 1],
      ['Una gran fiesta con todos tus conocidos', -2, 0],
      ['Abres una cuenta de ahorros en lugar de hacer fiesta', 1, -1],
      ['Una excursión para ver el mar por primera vez', -1, 1]] },
  ],
};

export function starterQuestion(language: string, childName: string, pick = Math.random()): Question {
  const pool = STARTER_QUESTIONS[language as StarterLanguage] ?? STARTER_QUESTIONS.en;
  const index = Math.min(pool.length - 1, Math.floor(pick * pool.length));
  const named = (text: string) => text.split('{{name}}').join(childName);
  return {
    id: `starter-${index}`,
    question: named(pool[index].question),
    options: pool[index].options.map(([text, financeDelta, maritalDelta], i) => ({
      id: 'ABCD'[i], text: named(text), cost: financeDelta, financeDelta, maritalDelta,
    })),
    isExtremeEvent: false,
  };
}
