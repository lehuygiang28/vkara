/**
 * Runtime polyfills for Samsung Smart TV browsers and Safari 12 / iOS 12.
 * Baseline: Tizen 6.0 / 2021 ≈ Chrome 76. Also shims Intl.PluralRules and
 * MediaQueryList EventTarget when missing (no-op on modern engines).
 *
 * Loaded beforeInteractive from the root layout. Every shim is guarded, so on
 * modern browsers this is a no-op. Syntax downleveling of the app bundles
 * themselves is handled by scripts/tv-downlevel.mjs. Chrome's translator is
 * handled by translate-dom-guard.js, not here.
 */
(function () {
    'use strict';

    /* String.prototype.replaceAll (Chrome 85) */
    if (typeof String.prototype.replaceAll !== 'function') {
        Object.defineProperty(String.prototype, 'replaceAll', {
            configurable: true,
            writable: true,
            value: function replaceAll(search, replacement) {
                if (this == null) throw new TypeError('replaceAll requires a string receiver');
                if (search != null) {
                    var match = search[Symbol.match];
                    var isRegExp = match === undefined ? search instanceof RegExp : Boolean(match);
                    if (isRegExp && String(search.flags).indexOf('g') === -1) {
                        throw new TypeError(
                            'String.prototype.replaceAll called with a non-global RegExp argument',
                        );
                    }
                    var replace = search[Symbol.replace];
                    if (replace != null) return replace.call(search, this, replacement);
                }
                var literal = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                return String(this).replace(new RegExp(literal, 'g'), replacement);
            },
        });
    }

    /* Array/String .at (Chrome 92) */
    function atImpl(n) {
        n = Math.trunc(n) || 0;
        if (n < 0) n += this.length;
        if (n < 0 || n >= this.length) return undefined;
        return this[n];
    }
    if (typeof Array.prototype.at !== 'function') {
        Object.defineProperty(Array.prototype, 'at', {
            configurable: true,
            writable: true,
            value: atImpl,
        });
    }
    if (typeof String.prototype.at !== 'function') {
        Object.defineProperty(String.prototype, 'at', {
            configurable: true,
            writable: true,
            value: atImpl,
        });
    }

    /* Object.hasOwn (Chrome 93) */
    if (typeof Object.hasOwn !== 'function') {
        Object.hasOwn = function (obj, key) {
            return Object.prototype.hasOwnProperty.call(Object(obj), key);
        };
    }

    /* Array.prototype.findLast / findLastIndex (Chrome 97) */
    if (typeof Array.prototype.findLast !== 'function') {
        Object.defineProperty(Array.prototype, 'findLast', {
            configurable: true,
            writable: true,
            value: function findLast(fn, thisArg) {
                for (var i = this.length - 1; i >= 0; i--) {
                    if (fn.call(thisArg, this[i], i, this)) return this[i];
                }
                return undefined;
            },
        });
    }
    if (typeof Array.prototype.findLastIndex !== 'function') {
        Object.defineProperty(Array.prototype, 'findLastIndex', {
            configurable: true,
            writable: true,
            value: function findLastIndex(fn, thisArg) {
                for (var i = this.length - 1; i >= 0; i--) {
                    if (fn.call(thisArg, this[i], i, this)) return i;
                }
                return -1;
            },
        });
    }

    /* crypto.randomUUID (Chrome 92) */
    if (window.crypto && typeof window.crypto.randomUUID !== 'function') {
        window.crypto.randomUUID = function () {
            var bytes = new Uint8Array(16);
            window.crypto.getRandomValues(bytes);
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            var hex = [];
            for (var i = 0; i < 16; i++) {
                hex.push((bytes[i] + 0x100).toString(16).slice(1));
            }
            return (
                hex.slice(0, 4).join('') +
                '-' +
                hex.slice(4, 6).join('') +
                '-' +
                hex.slice(6, 8).join('') +
                '-' +
                hex.slice(8, 10).join('') +
                '-' +
                hex.slice(10, 16).join('')
            );
        };
    }

    /* structuredClone (Chrome 98) — JSON-based approximation, sufficient for
       plain state objects (drops functions, Dates become strings). Guarded so
       real engines never see it. */
    if (typeof window.structuredClone !== 'function') {
        window.structuredClone = function (value) {
            if (value === undefined) return undefined;
            return JSON.parse(JSON.stringify(value));
        };
    }

    /* Intl.PluralRules (Safari 13). next-intl constructs this on first paint.
       Cardinal tables are not required — returning 'other' unblocks iOS 12. */
    if (typeof Intl !== 'undefined' && typeof Intl.PluralRules !== 'function') {
        Intl.PluralRules = function PluralRules(locale) {
            this.locale = locale == null ? 'en' : String(locale);
        };
        Intl.PluralRules.prototype.select = function select() {
            return 'other';
        };
        Intl.PluralRules.prototype.resolvedOptions = function resolvedOptions() {
            return { locale: this.locale, type: 'cardinal' };
        };
    }

    /* Promise.allSettled (Chrome 76). Xiaomi TV WebView 74 rejects Sentry's
       flush because the method is missing. */
    if (typeof Promise.allSettled !== 'function') {
        Promise.allSettled = function allSettled(values) {
            var pending = [];
            var list;
            try {
                list = Array.isArray(values) ? values : Array.from(values);
            } catch (error) {
                return Promise.reject(error);
            }
            for (var i = 0; i < list.length; i++) {
                pending.push(
                    Promise.resolve(list[i]).then(
                        function (value) {
                            return { status: 'fulfilled', value: value };
                        },
                        function (reason) {
                            return { status: 'rejected', reason: reason };
                        },
                    ),
                );
            }
            return Promise.all(pending);
        };
    }

    /* MediaQueryList EventTarget (Safari 14). Older engines only have
       addListener / removeListener. */
    if (
        typeof MediaQueryList !== 'undefined' &&
        MediaQueryList.prototype &&
        typeof MediaQueryList.prototype.addEventListener !== 'function' &&
        typeof MediaQueryList.prototype.addListener === 'function'
    ) {
        MediaQueryList.prototype.addEventListener = function addEventListener(type, listener) {
            if (type === 'change' && typeof listener === 'function') {
                this.addListener(listener);
            }
        };
        MediaQueryList.prototype.removeEventListener = function removeEventListener(
            type,
            listener,
        ) {
            if (
                type === 'change' &&
                typeof this.removeListener === 'function' &&
                typeof listener === 'function'
            ) {
                this.removeListener(listener);
            }
        };
    }
})();
