<script lang="ts" setup>
import { useI18n } from 'vue-i18n';
import GlassButton from '@/components/common/GlassButton.vue';
import type { RewardEntry } from './rewardEntries';

// Награда мини-карточками как у предметов: металлическая оправа, стекло цвета награды, значок, под ним — сколько
defineProps<{ entries: RewardEntry[] }>();

const { locale } = useI18n();
</script>

<template>
    <span class="reward-tiles">
        <span
            v-for="entry in entries"
            :key="entry.key"
            class="reward-tile"
            data-sound-hover="ui_hover_card"
            :style="{ '--rarity-color': entry.color }"
            v-tooltip="entry.tooltip"
        >
            <GlassButton tag="span" class="reward-tile-glass">
                <span class="reward-tile-icon"><component :is="entry.icon" size="100%" /></span>
                <span class="reward-tile-amount">{{ entry.amount != null ? `×${entry.amount.toLocaleString(locale)}` : entry.label }}</span>
            </GlassButton>
        </span>
    </span>
</template>

<style scoped>
.reward-tiles {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
}

.reward-tile {
    --glass-top: color-mix(in srgb, var(--rarity-color) 22%, transparent);
    --glass-mid: color-mix(in srgb, var(--rarity-color) 15%, transparent);
    --glass-bottom: color-mix(in srgb, var(--rarity-color) 9%, rgba(10, 14, 24, 0.5));
    position: relative;
    display: flex;
    width: 56px;
    height: 64px;
    box-sizing: border-box;
    padding: 4px;
    border-radius: 10px;
    box-shadow: 0 3px 2px 1px #181717, 0 2px 8px rgba(0, 0, 0, 0.55);
    font-family: 'Arial', sans-serif;
    text-shadow: var(--text-outline);
    transition: transform 0.2s cubic-bezier(0.34, 1.4, 0.64, 1);
    /* Своя прослойка заранее: подъём при наведении не перерисовывает тени и стекло (как у lootTile) */
    will-change: transform;
}

/* Металл только кольцом по краю */
.reward-tile::before {
    content: '';
    position: absolute;
    inset: 0;
    padding: 4px;
    border-radius: inherit;
    background: var(--metalic-background);
    box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.8);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    mask-composite: exclude;
    pointer-events: none;
}

.reward-tile:hover {
    transform: translateY(-2px);
}

.reward-tile .reward-tile-glass {
    --glass-glow: color-mix(in srgb, var(--rarity-color) 35%, transparent);
    flex: 1;
    min-width: 0;
    min-height: 0;
    row-gap: 3px;
    padding: 5px 2px 4px;
    border-radius: 6px;
    box-shadow:
        0 0 0 1px var(--rarity-color),
        0 0 0 2px #333,
        inset 0 2px 1px rgba(255, 255, 255, 0.35),
        inset 0 -3px 6px rgba(0, 0, 0, 0.25),
        inset 0 0 10px var(--glass-glow);
}

.reward-tile .reward-tile-glass::before {
    opacity: 0.35;
}

.reward-tile-glass > * {
    position: relative;
    z-index: 1;
}

/* Без пробегающего отблеска: карточка при наведении приподнимается и разгорается, без увеличения */
.reward-tile .reward-tile-glass::after {
    display: none;
}

.reward-tile:hover .reward-tile-glass {
    --glass-glow: color-mix(in srgb, var(--rarity-color) 70%, transparent);
}

.reward-tile-icon {
    width: 26px;
    height: 26px;
    filter:
        drop-shadow(0 1px 0 rgba(0, 0, 0, 0.9))
        drop-shadow(0 3px 2px rgba(0, 0, 0, 0.6))
        drop-shadow(0 0 5px color-mix(in srgb, var(--rarity-color) 55%, transparent));
}

.reward-tile-icon > :deep(svg) {
    display: block;
}

.reward-tile-amount {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: color-mix(in srgb, var(--rarity-color) 35%, #fff);
    font-size: 12px;
    font-weight: 800;
    line-height: 1;
}
</style>
