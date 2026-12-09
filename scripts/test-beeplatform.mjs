import { BeePlatform } from '../src/gameplay/BeePlatform.js';
import { BeeEntity } from '../src/core/BeeEntity.js';
import { BeeCollisionSystem } from '../src/physics/BeeCollisionSystem.js';

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function system(player, solids) {
    const sys = new BeeCollisionSystem({ checkCollision: () => true });
    sys.setGroup('player', [player]);
    sys.setGroup('solids', solids);
    sys.solid('player', 'solids');
    return sys;
}

function nearly(a, b, eps = 1e-6) {
    return Math.abs(a - b) <= eps;
}

function fakeCtx() {
    const calls = { save: 0, restore: 0, drawImage: 0 };
    return {
        calls,
        fillStyle: '#111',
        strokeStyle: '#111',
        lineWidth: 1,
        save() { calls.save += 1; },
        restore() { calls.restore += 1; },
        fillRect() {},
        strokeRect() {},
        drawImage() { calls.drawImage += 1; }
    };
}

{
    const p = new BeePlatform(0, 520, 80, 16, '#ffd700', 'brick');
    const ctx = fakeCtx();
    p.draw(ctx, {});
    assert(ctx.calls.save === 1 && ctx.calls.restore === 1, 'draw save/restore anche senza getAsset');
    assert(ctx.calls.drawImage === 0, 'senza getAsset non esplode e resta il rettangolo');
}

{
    const img = { width: 8, height: 8 };
    const p = new BeePlatform(0, 0, 40, 12, '#ff0', 'ok');
    const ctx = fakeCtx();
    p.draw(ctx, { getAsset: (key) => key === 'ok' ? img : null });
    assert(ctx.calls.drawImage === 1, 'texture via getAsset');
    assert(ctx.calls.save === 1 && ctx.calls.restore === 1, 'save/restore anche con texture');
}

{
    const ground = new BeePlatform(0, 100, 200, 20);
    const mover = new BeeEntity(40, 80, 24, 24);
    mover.vy = 80;
    mover.worldY = 90;
    const hit = mover.resolvePlatformCollision(ground);
    assert(hit === true && mover.isGrounded === true, 'solidità sul mover, non sulla piattaforma');
    assert(mover.worldY === 100 - 24, 'atterra sopra la piattaforma');
}

// Stabile a terra: isGrounded resta vero ogni frame dopo l'integrazione.
{
    const ground = new BeePlatform(0, 100, 200, 20);
    const player = new BeeEntity(40, 60, 24, 24);
    player.gravity = 500;
    const sys = system(player, [ground]);

    let groundedFrames = 0;
    for (let i = 0; i < 120; i++) {
        sys.run();
        player.update(1 / 60, null, null);
        if (player.isGrounded) groundedFrames += 1;
    }
    assert(groundedFrames > 100, `isGrounded non lampeggia da fermo: ${groundedFrames}/120 frame`);
    assert(nearly(player.worldY + player.height, 100, player.landingTolerance + 1), 'resta appoggiato senza penetrare');
}

// Più in alto: una piattaforma mobile che sale non ingoia un personaggio fermo.
{
    const plat = new BeePlatform(0, 200, 200, 20);
    const player = new BeeEntity(40, 176, 24, 24);
    player.gravity = 500;
    const sys = system(player, [plat]);
    for (let i = 0; i < 30; i++) { sys.run(); player.update(1 / 60, null, null); }

    let maxPenetration = 0;
    for (let i = 0; i < 60; i++) {
        plat.worldY -= 3;
        sys.run();
        player.update(1 / 60, null, null);
        maxPenetration = Math.max(maxPenetration, (player.worldY + player.height) - plat.worldY);
    }
    assert(maxPenetration <= player.landingTolerance + 1, `piattaforma che sale: nessuna compenetrazione, max ${maxPenetration}`);
}

// Laterale: una piattaforma che avanza contro un personaggio fermo lo spinge, non lo attraversa.
{
    const plat = new BeePlatform(0, 76, 100, 24);
    const player = new BeeEntity(100, 76, 24, 24);
    player.gravity = 0;
    const sys = system(player, [plat]);

    let maxOverlap = 0;
    for (let i = 0; i < 40; i++) {
        plat.worldX += 2;
        sys.run();
        player.update(1 / 60, null, null);
        const pb = player.getWorldAABB();
        const sb = plat.getWorldAABB();
        const ox = Math.min(pb.x + pb.width - sb.x, sb.x + sb.width - pb.x);
        const oy = Math.min(pb.y + pb.height - sb.y, sb.y + sb.height - pb.y);
        if (ox > 0 && oy > 0) maxOverlap = Math.max(maxOverlap, Math.min(ox, oy));
    }
    assert(maxOverlap <= 1e-6, `spinta laterale senza compenetrazione, max ${maxOverlap}`);
    assert(player.worldX > 100, 'il personaggio viene spostato dalla piattaforma mobile');
}

// In aria senza piattaforme: isGrounded deve restare false.
{
    const player = new BeeEntity(0, 0, 24, 24);
    player.gravity = 500;
    const sys = system(player, []);
    sys.run();
    player.update(1 / 60, null, null);
    assert(player.isGrounded === false, 'senza solidi sotto i piedi non è a terra');
}

// confirmGrounded tollera il distacco di un frame di gravità ma non un buco grande.
{
    const ground = new BeePlatform(0, 100, 200, 20);
    const player = new BeeEntity(40, 50, 24, 24);
    const sys = system(player, [ground]);
    sys.run();
    assert(sys.confirmGrounded(player) === false, 'lontano dal suolo: confirmGrounded false');
    player.worldY = 100 - player.height; // piedi esattamente sul bordo
    sys.run();
    assert(sys.confirmGrounded(player) === true, 'piedi sul bordo: confirmGrounded true');
}

console.log('BeePlatform tests ok');
