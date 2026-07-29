// Programmer: TONG Wai Kit

// Market3D millionaire data

export const QUESTION_BANK = [
    { type: 'knowledge', q: 'Which option means "apple" in Cantonese?', options: ['\u82f9\u679c ping4 gwo2', '\u8292\u679c mong1 gwo2', '\u83e0\u841d bo1 lo4', '\u897f\u74dc sai1 gwaa1'], answer: 0, difficulty: 1 },
    { type: 'knowledge', q: 'Which option means "salmon"?', options: ['\u7ea2\u886b\u9c7c hung4 saam1 jyu2', '\u4e09\u6587\u9c7c saam1 man4 jyu4', '\u732a\u8089 zyu1 juk6', '\u725b\u8089 ngau4 juk6'], answer: 1, difficulty: 1 },
    { type: 'knowledge', q: 'Which phrase is normally used to thank someone for a service?', options: ['m4 goi1', 'do1 ze6', 'deoi3 m4 zyu6', 'baai1 baai1'], answer: 0, difficulty: 1 },
    { type: 'knowledge', q: 'What does "zou2 san4" mean?', options: ['Good night', 'Good morning', 'See you later', 'Thank you'], answer: 1, difficulty: 1 },
    { type: 'knowledge', q: 'What does "gaai1 si5" mean?', options: ['School', 'Hospital', 'Market', 'Office'], answer: 2, difficulty: 1 },

    { type: 'knowledge', q: 'Which phrase means "How much is it?"', options: ['m4 goi1', 'gei2 do1 cin2', 'zou2 san4', 'hoeng1 gong2'], answer: 1, difficulty: 2 },
    { type: 'knowledge', q: 'What does "gaam2 gaa3" mean?', options: ['Discount / lower price', 'Pay by card', 'Take away', 'Fresh seafood'], answer: 0, difficulty: 2 },
    { type: 'knowledge', q: 'Which Jyutping matches "\u7ea2\u886b\u9c7c"?', options: ['hung4 saam1 jyu2', 'hung4 sam1 jyu2', 'hong4 saam1 jyu2', 'hung4 saam1 jyu4'], answer: 0, difficulty: 2 },
    { type: 'knowledge', q: 'What does "daa2 baau1" mean in a food stall?', options: ['Eat here', 'Take away / pack it up', 'Pay now', 'Wait a moment'], answer: 1, difficulty: 2 },
    { type: 'knowledge', q: 'Which phrase is normally used to thank someone for a gift?', options: ['m4 goi1', 'do1 ze6', 'zau2 sin1', 'jiu3 m4 jiu3'], answer: 1, difficulty: 2 },

    { type: 'knowledge', q: 'How many tones are used in the Jyutping system?', options: ['4', '5', '6', '9'], answer: 2, difficulty: 3 },
    { type: 'knowledge', q: 'Which final consonant group is usually classified as entering tone endings?', options: ['-m, -n, -ng', '-p, -t, -k', '-i, -u, -o', '-aa, -e, -oe'], answer: 1, difficulty: 3 },
    { type: 'knowledge', q: 'Which of the following is a velar initial?', options: ['m', 'ng', 'z', 'l'], answer: 1, difficulty: 3 },
    { type: 'knowledge', q: 'The final of "seoi2" is:', options: ['eoi', 'oi', 'ui', 'ing'], answer: 0, difficulty: 3 },
    { type: 'knowledge', q: 'Which example shows tone 6?', options: ['si1', 'si2', 'si4', 'si6'], answer: 3, difficulty: 3 }
];

export const PRIZE_LADDER = [
    { level: 1, xp: 20, label: '20 XP' },
    { level: 2, xp: 40, label: '40 XP' },
    { level: 3, xp: 60, label: '60 XP' },
    { level: 4, xp: 80, label: '80 XP' },
    { level: 5, xp: 100, label: '100 XP', safety: true },
    { level: 6, xp: 140, label: '140 XP' },
    { level: 7, xp: 180, label: '180 XP' },
    { level: 8, xp: 220, label: '220 XP' },
    { level: 9, xp: 260, label: '260 XP' },
    { level: 10, xp: 300, label: '300 XP', safety: true },
    { level: 11, xp: 340, label: '340 XP' },
    { level: 12, xp: 380, label: '380 XP' },
    { level: 13, xp: 420, label: '420 XP' },
    { level: 14, xp: 460, label: '460 XP' },
    { level: 15, xp: 500, label: '500 XP' }
];

export function getMillionaireQuestionBankUrls(win) {
    return [
        new URL('./millionaire-question-bank.json', win.location.href).toString()
    ];
}
