import { BeePhysicsWorld } from '../src/physics/BeePhysicsWorld.js';
import { BeeTransform } from '../src/core/BeeTransform.js';

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function body(world, options) {
    return world.createBody({
        transform: new BeeTransform({ x: options.x, y: options.y }),
        type: options.type,
        shape: { type: 'box', width: options.width, height: options.height },
        isTrigger: options.isTrigger === true,
        fixedRotation: true,
        restitution: 0,
        gravityScale: options.gravityScale == null ? 1 : options.gravityScale,
        vx: options.vx || 0
    });
}

{
    const world = new BeePhysicsWorld();
    const floor = body(world, { x: 0, y: 200, width: 200, height: 40, type: 'static', gravityScale: 0 });
    const box = body(world, { x: 0, y: 0, width: 20, height: 20, type: 'dynamic' });
    for (let i = 0; i < 240; i++) world.step(1 / 60);
    const floorTop = floor.pose.y - 20;
    const bottom = box.pose.y + 10;
    assert(bottom <= floorTop + 4, `il fondo supera il pavimento: ${bottom} contro ${floorTop}`);
    assert(bottom >= floorTop - 2, `la scatola non si è appoggiata: ${bottom} contro ${floorTop}`);
    assert(box.isGrounded === true, 'a terra isGrounded è true');
}

{
    const world = new BeePhysicsWorld();
    const box = body(world, { x: 0, y: 0, width: 20, height: 20, type: 'dynamic' });
    const floor = body(world, { x: 2000, y: 0, width: 40, height: 40, type: 'static', gravityScale: 0 });
    const hit = world.queryPoint(0, 0);
    assert(hit.length === 1 && hit[0] === box, 'queryPoint trova il corpo prima di qualunque step');
    assert(!hit.includes(floor), 'un pavimento lontano non entra nella query');

    const wide = body(world, { x: 0, y: 200, width: 800, height: 40, type: 'static', gravityScale: 0 });
    wide.readPose();
    wide.computeAABB();
    const above = world.queryPoint(0, wide.aabb.y - 1);
    assert(!above.includes(wide), 'appena sopra un pavimento largo il pavimento non c\'è');
    const onFloor = world.queryPoint(0, wide.aabb.y + 1);
    assert(onFloor.includes(wide), 'un punto dentro il pavimento lo trova');
}

{
    const world = new BeePhysicsWorld();
    const begins = [];
    const ends = [];
    world.onBeginOverlap = (a, b) => begins.push([a, b]);
    world.onEndOverlap = (a, b) => ends.push([a, b]);

    const sensor = body(world, {
        x: 0, y: 0, width: 40, height: 40, type: 'static', isTrigger: true, gravityScale: 0
    });
    const mover = body(world, {
        x: -80, y: 0, width: 10, height: 10, type: 'dynamic', gravityScale: 0
    });

    mover.transform.x = 0;
    world.step(1 / 60);
    world.step(1 / 60);
    assert(begins.length === 1, 'onBeginOverlap una volta all\'ingresso');
    assert(ends.length === 0, 'dentro il trigger non c\'è ancora una fine');

    mover.transform.x = 200;
    world.step(1 / 60);
    world.step(1 / 60);
    assert(ends.length === 1, 'onEndOverlap una volta all\'uscita');
    assert(begins.length === 1, 'l\'uscita non riapre l\'overlap');
}

{
    const world = new BeePhysicsWorld();
    let ends = 0;
    world.onBeginOverlap = () => {};
    world.onEndOverlap = () => { ends += 1; };
    const sensor = body(world, {
        x: 0, y: 0, width: 40, height: 40, type: 'static', isTrigger: true, gravityScale: 0
    });
    const mover = body(world, {
        x: 0, y: 0, width: 10, height: 10, type: 'dynamic', gravityScale: 0
    });
    world.step(1 / 60);
    sensor.destroy();
    assert(ends === 1, 'destroy del trigger dentro il dinamico notifica la fine');
    world.step(1 / 60);
    assert(ends === 1, 'la fine non si ripete allo step dopo');
    assert(mover.world === world, 'il dinamico resta nel mondo');
}

{
    const world = new BeePhysicsWorld();
    let begins = 0;
    world.onBeginOverlap = () => { begins += 1; };
    body(world, { x: 0, y: 0, width: 30, height: 30, type: 'static', isTrigger: true, gravityScale: 0 });
    body(world, { x: 0, y: 0, width: 30, height: 30, type: 'static', gravityScale: 0 });
    world.step(1 / 60);
    world.step(1 / 60);
    assert(begins === 1, 'due statici, uno trigger: onBeginOverlap una volta');
}

// Un trigger mai entrato, se distrutto, non deve notificare niente.
{
    const world = new BeePhysicsWorld();
    let begins = 0;
    let ends = 0;
    world.onBeginOverlap = () => { begins += 1; };
    world.onEndOverlap = () => { ends += 1; };
    const sensor = body(world, {
        x: 600, y: 600, width: 40, height: 40, type: 'static', isTrigger: true, gravityScale: 0
    });
    body(world, { x: 0, y: 0, width: 10, height: 10, type: 'dynamic', gravityScale: 0 });
    sensor.readPose();
    sensor.computeAABB();
    world.step(1 / 60);
    sensor.destroy();
    world.step(1 / 60);
    assert(begins === 0 && ends === 0, 'trigger mai entrato e distrutto: zero notifiche');
}

// Distruggere due volte lo stesso corpo non produce eventi o corpi fantasma.
{
    const world = new BeePhysicsWorld();
    let ends = 0;
    world.onBeginOverlap = () => {};
    world.onEndOverlap = () => { ends += 1; };
    const sensor = body(world, {
        x: 0, y: 0, width: 40, height: 40, type: 'static', isTrigger: true, gravityScale: 0
    });
    const mover = body(world, { x: 0, y: 0, width: 10, height: 10, type: 'dynamic', gravityScale: 0 });
    sensor.readPose();
    sensor.computeAABB();
    world.step(1 / 60);
    sensor.destroy();
    sensor.destroy();
    world.remove(sensor);
    world.step(1 / 60);
    assert(ends === 1, 'doppia destroy: un solo onEndOverlap');
    assert(world.bodies.length === 1 && world.bodies[0] === mover, 'la doppia remove non toglie altri corpi');
}

// Tre cicli ingresso/uscita: begin e end una sola volta per ogni passaggio.
{
    const world = new BeePhysicsWorld();
    const begins = [];
    const ends = [];
    world.onBeginOverlap = (a, b) => begins.push([a.id, b.id]);
    world.onEndOverlap = (a, b) => ends.push([a.id, b.id]);

    const sensor = body(world, {
        x: 0, y: 0, width: 40, height: 40, type: 'static', isTrigger: true, gravityScale: 0
    });
    const mover = body(world, {
        x: -80, y: 0, width: 10, height: 10, type: 'dynamic', gravityScale: 0
    });
    sensor.readPose();
    sensor.computeAABB();

    for (let cycle = 0; cycle < 3; cycle++) {
        mover.transform.x = 0;
        world.step(1 / 60);
        world.step(1 / 60);
        mover.transform.x = 200;
        world.step(1 / 60);
        world.step(1 / 60);
    }
    assert(begins.length === 3, `tre ingressi: tre onBeginOverlap, trovati ${begins.length}`);
    assert(ends.length === 3, `tre uscite: tre onEndOverlap, trovati ${ends.length}`);
}

// Larghezza zero: il corpo non entra mai nell'indice spaziale.
{
    const world = new BeePhysicsWorld();
    const thin = body(world, { x: 0, y: 0, width: 0, height: 12, type: 'static', gravityScale: 0 });
    thin.readPose();
    thin.computeAABB();
    world.step(1 / 60);
    assert(world.hash.itemCount === 0 && world.hash.insertCount === 0, 'corpo a larghezza zero fuori dall\'indice');
    const flat = body(world, { x: 0, y: 0, width: 12, height: 0, type: 'static', gravityScale: 0 });
    flat.readPose();
    flat.computeAABB();
    world.step(1 / 60);
    assert(world.hash.itemCount === 0, 'corpo ad altezza zero fuori dall\'indice');
}

// Cicli massicci di creazione/distruzione: il mondo e l'indice non trattengono nulla.
{
    const world = new BeePhysicsWorld();
    for (let cycle = 0; cycle < 30; cycle++) {
        const temp = [];
        for (let i = 0; i < 25; i++) {
            temp.push(body(world, { x: i * 8, y: 0, width: 6, height: 6, type: 'dynamic', gravityScale: 0 }));
        }
        world.step(1 / 60);
        for (const t of temp) t.destroy();
        world.step(1 / 60);
    }
    assert(world.bodies.length === 0, 'dopo tanti cicli non restano corpi nel mondo');
    assert(world.hash.itemCount === 0 && world.hash.cellCount === 0, 'l\'indice spaziale è completamente vuoto');
}

// L'array dei contatti non cresce senza limite dopo un picco di corpi.
{
    const world = new BeePhysicsWorld();
    const many = [];
    for (let i = 0; i < 40; i++) {
        many.push(body(world, {
            x: (i % 8) * 8, y: Math.floor(i / 8) * 8,
            width: 10, height: 10, type: 'dynamic', gravityScale: 0
        }));
    }
    world.step(1 / 60);
    const peakContacts = world.contactCount;
    for (const b of many) b.destroy();
    world.step(1 / 60);
    assert(world.contactCount === 0, 'nessun contatto a mondo vuoto');
    assert(peakContacts > 0, 'il picco aveva generato contatti reali');
}

console.log('BeePhysicsWorld tests ok');
