/**
 * Registrations with Argon CORE that are not tied to one panel: the tooltip class and the
 * supported actor types. Called from main.js in the argonInit hook.
 *
 * Shared helpers live in their own modules and are imported from there directly:
 * icons.js (ICONS, getUserIcon), format.js, ui/dom.js, ui/guards.js and ui/tooltip.js.
 */

import { SUPPORTED_ACTOR_TYPES } from "./constants.js";

/**
 * Space, in pixels, kept between a moved tooltip and the edge of the window when checking
 * whether it fits on one side of its button. Covers Foundry's own gap between a tooltip and
 * the element it belongs to.
 */
const TOOLTIP_FIT_MARGIN = 8;

/** Direction classes CORE puts on Foundry's tooltip container, removed before moving it. */
const DIRECTION_CLASSES = ["ech-tooltip-up", "ech-tooltip-down", "ech-tooltip-left", "ech-tooltip-right"];

/** Position properties Foundry and CORE set on the tooltip container, cleared before moving it. */
const POSITION_PROPERTIES = ["top", "right", "bottom", "left"];

/**
 * Whether two rectangles overlap.
 * @param {DOMRect} a
 * @param {DOMRect} b
 * @returns {boolean}
 */
function rectsOverlap(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Lists the directions to try, in order, for a tooltip that covers its button.
 *
 * Directions with room for the whole tooltip come first, in order of preference: above or
 * below (closest to CORE's own placement), then the side of the button with more room, then
 * the other side. Directions without enough room follow, those with the most room first, so
 * that a very large tooltip on a small window still ends up where it covers least.
 * @param {DOMRect} buttonRect - The button the tooltip belongs to.
 * @param {DOMRect} tooltipRect - The tooltip as currently placed (only its size is used).
 * @returns {string[]} Directions from Foundry's TooltipManager.TOOLTIP_DIRECTIONS.
 */
function directionsToTry(buttonRect, tooltipRect) {
    const { UP, DOWN, LEFT, RIGHT } = foundry.helpers.interaction.TooltipManager.TOOLTIP_DIRECTIONS;
    const room = {
        [UP]: buttonRect.top,
        [DOWN]: window.innerHeight - buttonRect.bottom,
        [LEFT]: buttonRect.left,
        [RIGHT]: window.innerWidth - buttonRect.right,
    };
    const needed = {
        [UP]: tooltipRect.height,
        [DOWN]: tooltipRect.height,
        [LEFT]: tooltipRect.width,
        [RIGHT]: tooltipRect.width,
    };
    const sides = room[RIGHT] >= room[LEFT] ? [RIGHT, LEFT] : [LEFT, RIGHT];
    const preferred = [UP, DOWN, ...sides];
    const fits = (direction) => room[direction] >= needed[direction] + TOOLTIP_FIT_MARGIN;
    const fitting = preferred.filter(fits);
    const tooSmall = preferred.filter((direction) => !fits(direction)).sort((a, b) => room[b] - room[a]);
    return [...fitting, ...tooSmall];
}

/**
 * Defines a custom tooltip class for the RMU HUD.
 * @param {object} CoreHUD - The Argon CoreHUD object.
 */
export function defineTooltip(CoreHUD) {
    const BaseTooltip = CoreHUD.ARGON?.CORE?.Tooltip;

    if (!BaseTooltip) {
        console.warn("[ECH-RMU] Argon CORE.Tooltip base class not found; skipping custom tooltip.");
        return;
    }

    /**
     * CORE's tooltip with the module's class added, so the module CSS can adjust our
     * tooltips without touching those of other Argon extensions. It also moves a tooltip
     * that would cover its own button (see _moveOffButton).
     * @augments BaseTooltip
     */
    class RMUTooltip extends BaseTooltip {
        get classes() {
            return [...super.classes, "ech-rmu-tooltip"];
        }

        async render(...args) {
            const element = await super.render(...args);
            this._moveOffButton();
            return element;
        }

        /**
         * Moves the tooltip to another side of its button when CORE's placement covers the
         * button.
         *
         * CORE opens tooltips above the button (in the Compact style, above the whole open
         * tray), and Foundry then keeps the tooltip inside the window. When there is not
         * enough room above (a long skill or spell panel reaching near the top of the
         * screen), the tooltip is pushed down over the button. CORE's tooltips take pointer
         * events, so the tooltip then sits under the cursor: the button loses its hover, the
         * tooltip closes, the button is hovered again and the tooltip reopens. The result is
         * a flickering tooltip and a button that cannot be clicked.
         *
         * Each candidate direction (see directionsToTry) is placed and then measured, and the
         * first placement that leaves the button clear is kept. Measuring the real result,
         * rather than trusting the room calculation alone, also covers Foundry's own
         * adjustments (its gap to the button, keeping the tooltip inside the window) and
         * CORE's tooltip scale setting. All placements happen in the same frame, so only the
         * final one is ever drawn. Tooltips that do not cover their button are left exactly
         * where CORE put them.
         *
         * The check runs again on the next frame, in case the tooltip changed size once the
         * browser laid it out (for example when its description wraps differently).
         * @param {boolean} [isRecheck=false] - Whether this is the next-frame check.
         */
        _moveOffButton(isRecheck = false) {
            if (!this._isShown()) return;
            const buttonRect = this._triggerElement.getBoundingClientRect();
            const tooltipRect = game.tooltip.tooltip.getBoundingClientRect();
            if (rectsOverlap(buttonRect, tooltipRect)) this._placeClearOf(buttonRect, tooltipRect);
            if (!isRecheck) requestAnimationFrame(() => this._moveOffButton(true));
        }

        /**
         * Places the tooltip in each candidate direction until it no longer covers the button.
         * If every direction still overlaps, the last placement (the one with the least
         * overlap by room) is kept.
         * @param {DOMRect} buttonRect
         * @param {DOMRect} tooltipRect - The current placement, used for the tooltip's size.
         */
        _placeClearOf(buttonRect, tooltipRect) {
            for (const direction of directionsToTry(buttonRect, tooltipRect)) {
                this._placeTooltip(direction);
                if (!rectsOverlap(buttonRect, game.tooltip.tooltip.getBoundingClientRect())) return;
            }
        }

        /**
         * Whether this tooltip is the one Foundry is currently showing. The pointer may have
         * left the button (or moved to another one) by the time a check runs.
         * @returns {boolean}
         */
        _isShown() {
            const container = game.tooltip?.tooltip;
            return ui.ARGON?._tooltip === this && Boolean(container?.classList.contains("ech-tooltip-container"));
        }

        /**
         * Asks Foundry to place the tooltip again, in the given direction. Its earlier
         * position and direction class are cleared first: a new placement only sets the
         * properties its own direction needs, and a stale one (for example a bottom offset
         * left by an upward placement) would stretch the tooltip. CORE's scale is set again
         * afterwards, as CORE does after its own placement.
         * @param {string} direction - One of Foundry's TooltipManager.TOOLTIP_DIRECTIONS.
         */
        _placeTooltip(direction) {
            const container = game.tooltip.tooltip;
            this._orientation = direction;
            container.classList.remove(...DIRECTION_CLASSES);
            for (const property of POSITION_PROPERTIES) container.style.removeProperty(property);
            game.tooltip.activate(this._triggerElement, {
                html: this.element,
                cssClass: `ech-tooltip-container ${this.directionClass}`,
                direction,
            });
            game.tooltip.tooltip.style.setProperty("--ech-tooltip-scale", game.settings.get("enhancedcombathud", "tooltipScale"));
        }
    }

    CoreHUD.defineTooltip(RMUTooltip);
}

/**
 * Defines the actor types that the RMU HUD will activate for.
 * @param {object} CoreHUD - The Argon CoreHUD object.
 */
export function defineSupportedActorTypes(CoreHUD) {
    CoreHUD.defineSupportedActorTypes([...SUPPORTED_ACTOR_TYPES]);
}
