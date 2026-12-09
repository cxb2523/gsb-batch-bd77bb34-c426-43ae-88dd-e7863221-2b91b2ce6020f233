/**
 * BeeCollisionSystem: entity groups and rules.
 * Broadphase: BeeSpatialHash. Narrowphase resta AABB / collidesWith.
 */

import { BeeSpatialHash, spatialAabbOf } from './BeeSpatialHash.js';

export class BeeCollisionSystem {
    constructor(engine) {
        this.engine = engine;
        /** @type {Map<string, object[]>} */
        this.groups = new Map();
        /** @type {{ type: string }[]} */
        this.rules = [];
        this.hash = new BeeSpatialHash();
        this.#activeA = [];
        this.#activeB = [];
    }

    #activeA;
    #activeB;

    clear() {
        this.groups.clear();
        this.rules = [];
        this.hash.clear();
        return this;
    }

    #requireName(name) {
        if (typeof name !== 'string' || name === '') {
            throw new Error('BeeCollisionSystem: name required');
        }
    }

    createGroup(name) {
        this.#requireName(name);
        if (!this.groups.has(name)) {
            this.groups.set(name, []);
        }
        return this;
    }

    setGroup(name, entities) {
        this.#requireName(name);
        if (!Array.isArray(entities)) {
            throw new Error('BeeCollisionSystem.setGroup: entities must be an array');
        }
        this.groups.set(name, entities.slice());
        for (const e of this.groups.get(name)) {
            if (e && 'collisionSystem' in e) e.collisionSystem = this;
        }
        return this;
    }

    add(name, entity) {
        this.#requireName(name);
        this.createGroup(name);
        const list = this.groups.get(name);
        if (entity && !list.includes(entity)) {
            list.push(entity);
            if ('collisionSystem' in entity) entity.collisionSystem = this;
        }
        return this;
    }

    remove(name, entity) {
        this.#requireName(name);
        const list = this.groups.get(name);
        if (!list) return this;
        const index = list.indexOf(entity);
        if (index >= 0) list.splice(index, 1);
        return this;
    }

    #fillActive(name, out) {
        out.length = 0;
        const list = this.groups.get(name);
        if (!list || list.length === 0) return out;
        for (let i = 0; i < list.length; i++) {
            const e = list[i];
            if (e && e.active !== false && !e.destroyed) {
                // Backfill: così BeeEntity.integrate può riconfermare l'appoggio
                // anche quando i gruppi vengono riassegnati a ogni scena.
                if ('collisionSystem' in e && e.collisionSystem !== this) {
                    e.collisionSystem = this;
                }
                out.push(e);
            }
        }
        return out;
    }

    solid(moversGroup, solidsGroup) {
        this.#requireName(moversGroup);
        this.#requireName(solidsGroup);
        const exists = this.rules.some((rule) =>
            rule.type === 'solid' && rule.movers === moversGroup && rule.solids === solidsGroup
        );
        if (!exists) {
            this.rules.push({ type: 'solid', movers: moversGroup, solids: solidsGroup });
        }
        return this;
    }

    overlap(groupA, groupB, callback) {
        this.#requireName(groupA);
        this.#requireName(groupB);
        if (typeof callback !== 'function') {
            throw new Error('BeeCollisionSystem.overlap: callback required');
        }
        const exists = this.rules.some((rule) =>
            rule.type === 'overlap' && rule.a === groupA && rule.b === groupB && rule.callback === callback
        );
        if (!exists) {
            this.rules.push({ type: 'overlap', a: groupA, b: groupB, callback });
        }
        return this;
    }

    run() {
        for (let r = 0; r < this.rules.length; r++) {
            const rule = this.rules[r];
            if (rule.type === 'solid') {
                this.#resolveSolid(rule.movers, rule.solids);
            } else if (rule.type === 'overlap') {
                this.#resolveOverlap(rule.a, rule.b, rule.callback);
            }
        }
        // I mover sono integrati dopo questa run: la verifica di appoggio viene
        // messa a disposizione di BeeEntity.integrate così lo stato "a terra"
        // resta valido anche alla fine del frame (niente flicker di isGrounded).
        this.#groundRules.length = 0;
        for (let r = 0; r < this.rules.length; r++) {
            const rule = this.rules[r];
            if (rule.type === 'solid') this.#groundRules.push(rule);
        }
    }

    #groundRules = [];

    /**
     * Ricalcola lo stato di appoggio di un singolo mover dopo l'integrazione.
     * Il mover è "a terra" se esiste un solido attivo con la faccia superiore
     * immediatamente sotto i suoi piedi (entro la tolleranza d'atterraggio).
     * È auto-contenuta (non dipende dall'hash lasciato da run()) e non muove
     * niente: conferma soltanto il contatto alla fine del frame, così isGrounded
     * non lampeggia tra la run delle collisioni e l'integrazione delle entità.
     */
    confirmGrounded(mover) {
        if (!mover || mover.destroyed || mover.active === false) return false;
        const box = spatialAabbOf(mover);
        if (!box || !(box.width > 0) || !(box.height > 0)) return false;
        // La tolleranza d'atterraggio più il gradino di gravità di un frame:
        // un personaggio atterra con vy=0, poi la gravità lo riabbassa di g·dt
        // prima della prossima run solida. Quel distacco (pochi decimi di pixel
        // a 60fps) non deve far lampeggiare isGrounded.
        const gravityStep = Math.abs(Number(mover.gravity) || 0) / 60;
        const upperTolerance = (Number(mover.landingTolerance) || 0) + gravityStep + 0.5;
        // Verso l'interno del pavimento si ammette solo una lieve compenetrazione
        // (slop di risoluzione), non l'intera finestra: altrimenti un soffitto
        // subito sopra la testa verrebbe scambiato per un appoggio.
        const lowerTolerance = 1 + gravityStep;
        const feet = box.y + box.height;

        for (let r = 0; r < this.#groundRules.length; r++) {
            const solids = this.#fillActive(this.#groundRules[r].solids, this.#activeB);
            for (let i = 0; i < solids.length; i++) {
                const solid = solids[i];
                const sBox = spatialAabbOf(solid);
                if (!sBox || !(sBox.width > 0) || !(sBox.height > 0)) continue;
                const horizontalOverlap = Math.min(
                    box.x + box.width - sBox.x,
                    sBox.x + sBox.width - box.x
                );
                if (horizontalOverlap <= 0) continue;
                const solidTop = sBox.y;
                if (solidTop >= feet - lowerTolerance && solidTop <= feet + upperTolerance) {
                    return true;
                }
            }
        }
        return false;
    }

    #resolveSolid(moversGroup, solidsGroup) {
        const movers = this.#fillActive(moversGroup, this.#activeA).slice();
        const solids = this.#fillActive(solidsGroup, this.#activeB).slice();
        if (movers.length === 0 || solids.length === 0) return;

        const hash = this.hash;
        hash.clear();
        for (let i = 0; i < solids.length; i++) {
            hash.insert(solids[i], spatialAabbOf(solids[i]));
        }

        for (let i = 0; i < movers.length; i++) {
            const mover = movers[i];
            if (typeof mover.resolvePlatformCollision !== 'function') continue;
            const box = spatialAabbOf(mover);
            const nearby = hash.query(box).slice();
            for (let j = 0; j < nearby.length; j++) {
                mover.resolvePlatformCollision(nearby[j]);
            }
        }
    }

    #resolveOverlap(groupA, groupB, callback) {
        const listA = this.#fillActive(groupA, this.#activeA).slice();
        const listB = this.#fillActive(groupB, this.#activeB).slice();
        if (listA.length === 0 || listB.length === 0) return;

        const same = groupA === groupB;
        const hash = this.hash;
        hash.clear();
        const indexed = same ? listA : listB;
        for (let i = 0; i < indexed.length; i++) {
            hash.insert(indexed[i], spatialAabbOf(indexed[i]));
        }

        const order = same ? new Map() : null;
        if (order) {
            for (let i = 0; i < listA.length; i++) order.set(listA[i], i);
        }

        const engine = this.engine;
        for (let i = 0; i < listA.length; i++) {
            const a = listA[i];
            const nearby = hash.query(spatialAabbOf(a)).slice();
            for (let j = 0; j < nearby.length; j++) {
                const b = nearby[j];
                if (a === b) continue;
                // Stesso gruppo: una coppia non ordinata, nell'ordine del gruppo.
                if (order && !(order.get(b) > i)) continue;
                const hit = a.collidesWith
                    ? a.collidesWith(b)
                    : engine.checkCollision(a, b);
                if (hit) callback(a, b, engine);
            }
        }
    }
}
