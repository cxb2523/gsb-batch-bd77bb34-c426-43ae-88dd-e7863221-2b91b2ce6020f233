import { BeeEnemy } from '../src/gameplay/BeeEnemy.js';
import { BeeEntity } from '../src/core/BeeEntity.js';
import { BeePool } from '../src/core/BeePool.js';
import { BeePhysicsWorld } from '../src/physics/BeePhysicsWorld.js';

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

{
    const e = new BeeEnemy(250, 100, 40, 32);
    e.setPatrolBounds(200, 380);
    e.speed = 500;
    e.update(1, null, null);
    assert(e.worldX + e.width <= 380 + 1e-6, `non sfora maxX-width: ${e.worldX} + ${e.width}`);
    assert(e.worldX === 380 - e.width, 'clamp destro sul muro');
    assert(e.speed < 0, 'inverte verso sinistra');

    e.speed = -500;
    e.update(1, null, null);
    assert(e.worldX >= 200 - 1e-6, `non scende sotto minX: ${e.worldX}`);
    assert(e.worldX === 200, 'clamp sinistro sul muro');
    assert(e.speed > 0, 'inverte verso destra');
}

{
    const e = new BeeEnemy(220, 100, 40, 32);
    e.setPatrolBounds(200, 380);
    e.speed = 90;
    for (let i = 0; i < 80; i++) {
        e.update(0.05, null, null);
        assert(e.worldX >= 200 - 1e-6, `frame ${i}: sotto minX ${e.worldX}`);
        assert(e.worldX + e.width <= 380 + 1e-6, `frame ${i}: oltre maxX ${e.worldX + e.width}`);
    }
}

{
    const e = new BeeEnemy(250, 100, 32, 32);
    e.setPatrolBounds(200, 380);
    e.speed = 80;
    const x = e.worldX;
    const dir = e.speed;
    e.active = false;
    e.update(1, null, null);
    assert(e.worldX === x && e.speed === dir, 'inactive non si muove');

    e.active = true;
    e.destroyed = true;
    e.update(1, null, null);
    assert(e.worldX === x && e.speed === dir, 'destroyed non si muove');
}

{
    const hub = new BeeEntity(100, 0, 10, 10);
    const e = new BeeEnemy(0, 50, 32, 32);
    hub.addChild(e);
    e.setPatrolBounds(100, 180);
    e.speed = 40;
    const y0 = e.worldY;
    e.update(0.5, null, null);
    assert(e.worldX > 100, 'cade/pattuglia in worldX, non y locale');
    assert(e.y !== e.worldX, 'con parent locale e mondo differiscono');
    assert(e.worldY === y0, 'patrol non tocca Y');
}

// Pool: un nemico riutilizzato riparte da stato pulito (niente eredità dal ciclo prima).
{
    const pool = new BeePool({ create: () => new BeeEnemy(0, 0, 32, 32), max: 4 });
    const first = pool.acquire();
    first.speed = -137;
    first.vx = 11;
    first.vy = -22;
    first.isGrounded = true;
    first.setPatrolBounds(5, 500);
    first.destroy();

    const reused = pool.acquire();
    assert(reused === first, 'il pool riusa la stessa istanza');
    assert(reused.speed === 50, `la direzione/pattuglia torna al default, trovato ${reused.speed}`);
    assert(reused.vx === 0 && reused.vy === 0, 'velocità residue azzerate');
    assert(reused.isGrounded === false, 'stato di appoggio pulito');
    assert(reused.minX === null && reused.maxX === null, 'i limiti di pattuglia vecchi non restano');
    assert(reused.active === true && reused.destroyed === false, 'il nemico riacquisito è attivo');
}

// Pool + corpo fisico: il corpo esce dal mondo dormendo e vi rientra pulito al wake.
{
    const world = new BeePhysicsWorld();
    const pool = new BeePool({
        create: () => {
            const enemy = new BeeEnemy(0, 0, 32, 32);
            enemy.addRigidBody({ type: 'dynamic', world });
            return enemy;
        },
        max: 4
    });
    const enemy = pool.acquire();
    assert(world.bodies.includes(enemy.body), 'il corpo del nemico attivo è nel mondo');
    enemy.body.vx = 77;
    enemy.body.vy = -55;
    enemy.body.isGrounded = true;
    enemy.destroy();

    assert(world.bodies.length === 0, 'al rilascio il corpo esce dal mondo fisico');
    assert(enemy.body.world === null && enemy.body.enabled === false, 'il corpo dorme fuori dall\'indice');

    const again = pool.acquire();
    assert(again === enemy, 'stessa istanza nemica riacquisita');
    assert(world.bodies.includes(again.body), 'il corpo torna nel mondo al wake');
    assert(again.body.entity === again, 'la proprietà del corpo punta di nuovo al nemico');
    assert(again.body.vx === 0 && again.body.vy === 0, 'niente velocità ereditate');
    assert(again.body.isGrounded === false && again.body.enabled === true, 'stato fisico pulito e attivo');
    again.destroy();

    // Raffica di acquisizioni/rilasci: il mondo non trattiene corpi dormienti.
    for (let cycle = 0; cycle < 30; cycle++) {
        const live = [];
        for (let i = 0; i < 4; i++) live.push(pool.acquire());
        for (const item of live) item.destroy();
    }
    assert(world.bodies.length === 0, 'dopo tanti cicli il mondo è vuoto');
    assert(pool.size <= 4, 'il pool non cresce oltre il massimo');
}

console.log('BeeEnemy tests ok');
