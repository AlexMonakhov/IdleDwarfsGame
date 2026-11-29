import type { Component } from 'vue';
import { CHEST_ICONS } from '@/components/inventory/lootStyles';
import { CURRENCY_COLORS } from '@/components/mail/mailCurrencies';
import { chestLabel } from '@/i18n';
import { IconCoin, IconElderSeal, IconExperience, IconRainbowCoin } from '@/components/icons/ui';
import type { RewardInfo } from '@/models/types/Inventory';

// Одна позиция награды для мини-карточек (RewardTiles): значок, сколько, подсказка и цвет стекла
export interface RewardEntry {
    key: string;
    icon: Component;
    // Число под значком; без него — label (название рамки)
    amount?: number;
    label?: string;
    tooltip: string;
    color: string;
}

type Translate = (key: string) => string;

const CHEST_COLOR = '#d6a878';

// Награда RewardInfo (+ радужные монеты и печати) позициями: монеты, сундуки (одинаковые — одной карточкой с числом),
// печати, золото. Опыт — только если withExperience: в тесных местах он идёт молча вместе с золотом
export function rewardEntries(
    t: Translate,
    reward: RewardInfo,
    extra: { rainbowCoins?: number; elderSeals?: number; withExperience?: boolean } = {},
): RewardEntry[] {
    const entries: RewardEntry[] = [];
    if (extra.rainbowCoins) {
        entries.push({ key: 'rainbow', icon: IconRainbowCoin, amount: extra.rainbowCoins, tooltip: t('shop.currency.rainbowCoins'), color: CURRENCY_COLORS.RainbowCoins });
    }
    const chests = new Map<string, RewardEntry>();
    for (const chest of reward.chests) {
        const key = `${chest.type}:${chest.level}:${chest.element}`;
        const entry = chests.get(key);
        if (entry) entry.amount = (entry.amount ?? 1) + 1;
        else chests.set(key, { key, icon: CHEST_ICONS[chest.type], amount: 1, tooltip: chestLabel(chest), color: CHEST_COLOR });
    }
    entries.push(...chests.values());
    if (extra.elderSeals) {
        entries.push({ key: 'seals', icon: IconElderSeal, amount: extra.elderSeals, tooltip: t('resources.elderSeals'), color: CURRENCY_COLORS.ElderSeals });
    }
    if (reward.gold) entries.push({ key: 'gold', icon: IconCoin, amount: reward.gold, tooltip: t('resources.gold'), color: CURRENCY_COLORS.Gold });
    if (extra.withExperience && reward.experience) {
        entries.push({ key: 'exp', icon: IconExperience, amount: reward.experience, tooltip: t('resources.experience'), color: CURRENCY_COLORS.Experience });
    }
    return entries;
}
