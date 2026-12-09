import { BeeSpatialHash } from '../src/physics/BeeSpatialHash.js';

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

// Gli oggetti senza area non entrano nell'indice.
{
    const hash = new BeeSpatialHash({ cellSize: 64 });
    hash.insert({ id: 1 }, { x: 0, y: 0, width: 0, height: 10 });
    hash.insert({ id: 2 }, { x: 0, y: 0, width: 10, height: 0 });
    hash.insert({ id: 3 }, { x: 0, y: 0, width: -5, height: 10 });
    assert(hash.itemCount === 0 && hash.insertCount === 0, 'larghezza/altezza zero o negatie: fuori dall\'indice');

    hash.insert({ id: 4 }, { x: 0, y: 0, width: 10, height: 10 });
    assert(hash.itemCount === 1 && hash.insertCount === 1, 'un oggetto valido viene indicizzato');
}

// clear() elimina anche le chiavi delle celle: niente Map che cresce all'infinito.
{
    const hash = new BeeSpatialHash({ cellSize: 16 });
    for (let cycle = 0; cycle < 200; cycle++) {
        // Oggetti sempre in celle nuove, poi svuotamento.
        hash.insert({ id: cycle * 2 }, { x: cycle * 137, y: cycle * 91, width: 8, height: 8 });
        hash.insert({ id: cycle * 2 + 1 }, { x: cycle * 137 + 50, y: cycle * 91 + 50, width: 8, height: 8 });
        hash.clear();
    }
    assert(hash.itemCount === 0 && hash.cellCount === 0, 'dopo 200 cicli clear non restano celle vuote');
}

// query e forEachPair continuano a funzionare dopo chiari ripetuti.
{
    const hash = new BeeSpatialHash({ cellSize: 64 });
    const a = { id: 1 };
    const b = { id: 2 };
    hash.insert(a, { x: 0, y: 0, width: 20, height: 20 });
    hash.insert(b, { x: 10, y: 10, width: 20, height: 20 });
    let pairs = 0;
    hash.forEachPair(() => { pairs += 1; });
    assert(pairs === 1, 'una coppia sovrapposta rilevata una volta');

    hash.clear();
    hash.insert(a, { x: 0, y: 0, width: 20, height: 20 });
    const found = hash.query({ x: 0, y: 0, width: 20, height: 20 });
    assert(found.length === 1 && found[0] === a, 'query funziona dopo un clear');
}

// Gli oggetti senza id numerico usano il WeakMap interno e restano tracciabili.
{
    const hash = new BeeSpatialHash({ cellSize: 16 });
    const item = { x: 5, y: 5, width: 8, height: 8 };
    hash.insert(item);
    const found = hash.query({ x: 0, y: 0, width: 16, height: 16 });
    assert(found.includes(item), 'oggetto senza id numerico comunque rintracciabile');
}

console.log('BeeSpatialHash tests ok');
