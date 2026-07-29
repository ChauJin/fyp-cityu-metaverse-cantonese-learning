// Programmer: TONG Wai Kit

// Market3D UI helpers

export function createLeagues(t) {
    return [
            { name_key: 'league_bronze', min_xp: 0, color: '#CD7F32', icon: '🥉', get name() { return t(this.name_key); } },
            { name_key: 'league_silver', min_xp: 100, color: '#C0C0C0', icon: '🥈', get name() { return t(this.name_key); } },
            { name_key: 'league_gold', min_xp: 300, color: '#FFD700', icon: '🥇', get name() { return t(this.name_key); } },
            { name_key: 'league_emerald', min_xp: 600, color: '#50C878', icon: '💎', get name() { return t(this.name_key); } },
            { name_key: 'league_sapphire', min_xp: 1000, color: '#0F52BA', icon: '💠', get name() { return t(this.name_key); } },
            { name_key: 'league_ruby', min_xp: 1500, color: '#E0115F', icon: '❤️', get name() { return t(this.name_key); } },
            { name_key: 'league_diamond', min_xp: 2500, color: '#B9F2FF', icon: '💎', get name() { return t(this.name_key); } },
        ];
}
