<script lang="ts" setup>
// Подсветка полученного (дворф после слияния, извлечённая способность): за карточкой свет её цвета
// по контуру и мягкие лучи, как у порогов шкалы заданий. Карточка появляется с «отскоком»
defineProps<{ color: string; radius?: string }>();
</script>

<template>
    <span class="reveal-glow" :style="{ '--reveal-color': color, '--reveal-radius': radius ?? '16px' }">
        <span class="reveal-glow-rays"></span>
        <span class="reveal-glow-light"></span>
        <span class="reveal-glow-content"><slot /></span>
    </span>
</template>

<style scoped>
.reveal-glow {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    animation: reveal-pop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.reveal-glow-content {
    position: relative;
    display: inline-flex;
}

/* Свет по контуру карточки: дышит */
.reveal-glow-light {
    position: absolute;
    inset: 2px;
    z-index: -1;
    border-radius: var(--reveal-radius);
    box-shadow:
        0 0 12px 3px var(--reveal-color),
        0 0 30px 10px color-mix(in srgb, var(--reveal-color) 55%, transparent),
        0 0 60px 20px color-mix(in srgb, var(--reveal-color) 25%, transparent);
    pointer-events: none;
    animation: reveal-breathe 1.6s ease-in-out infinite;
}

/* Лучи: два слоя мягких лучей навстречу друг другу, в центре сияние, к краю гаснут */
.reveal-glow-rays {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 200%;
    aspect-ratio: 1;
    z-index: -2;
    translate: -50% -50%;
    border-radius: 50%;
    background: radial-gradient(closest-side, color-mix(in srgb, var(--reveal-color) 50%, transparent) 0%, transparent 50%);
    -webkit-mask: radial-gradient(closest-side, #000 25%, rgba(0, 0, 0, 0.5) 50%, transparent 76%);
    mask: radial-gradient(closest-side, #000 25%, rgba(0, 0, 0, 0.5) 50%, transparent 76%);
    pointer-events: none;
    animation: reveal-breathe 1.6s ease-in-out infinite;
}

.reveal-glow-rays::before,
.reveal-glow-rays::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
}

.reveal-glow-rays::before {
    background: repeating-conic-gradient(from 0deg,
        transparent 0deg,
        color-mix(in srgb, var(--reveal-color) 75%, #fff) 4deg,
        transparent 9deg,
        transparent 22.5deg);
    filter: blur(1.5px);
    animation: reveal-spin 28s linear infinite;
}

.reveal-glow-rays::after {
    background: repeating-conic-gradient(from 11deg,
        transparent 0deg,
        color-mix(in srgb, var(--reveal-color) 60%, transparent) 3deg,
        transparent 7deg,
        transparent 30deg);
    filter: blur(2px);
    opacity: 0.8;
    animation: reveal-spin 42s linear infinite reverse;
}

@keyframes reveal-pop {
    from { scale: 0.6; opacity: 0; }
}

@keyframes reveal-breathe {
    0%, 100% { opacity: 0.7; }
    50% { opacity: 1; }
}

@keyframes reveal-spin {
    to { rotate: 360deg; }
}
</style>
