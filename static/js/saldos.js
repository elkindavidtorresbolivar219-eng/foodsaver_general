// SALDOS CONECTADOS A LA BASE DE DATOS
let resumenSaldos = { admin: 0, proveedores: [], trabajadores: [], total_deuda: 0, total_trabajadores: 0 };

function formatearMoneda(valor) {
    return '$' + Number(valor).toLocaleString('es-CO');
}

function escapar(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Acepta un objeto (se envía como JSON) o un FormData (el navegador pone el Content-Type)
async function apiSaldos(url, cuerpo) {
    const opciones = { credentials: 'same-origin' };
    if (cuerpo) {
        opciones.method = 'POST';
        if (cuerpo instanceof FormData) {
            opciones.body = cuerpo;
        } else {
            opciones.headers = { 'Content-Type': 'application/json' };
            opciones.body = JSON.stringify(cuerpo);
        }
    }
    const resp = await fetch(url, opciones);
    let datos = {};
    try { datos = await resp.json(); } catch (e) {}
    if (!resp.ok) throw new Error(datos.error || 'No se pudo comunicar con el servidor.');
    return datos;
}

function avisarSaldo(texto) {
    return typeof window.avisar === 'function' ? window.avisar(texto) : alert(texto);
}

function llenarSelect(id, lista, textoVacio, etiqueta) {
    const sel = document.getElementById(id);
    if (!sel) return;
    const actual = sel.value;
    sel.innerHTML = `<option value="">${textoVacio}</option>` +
        lista.map(x => `<option value="${x.id}">${escapar(etiqueta(x))}</option>`).join('');
    if (lista.some(x => String(x.id) === actual)) sel.value = actual;
}

async function cargarSaldos() {
    try {
        const [resumen, movimientos] = await Promise.all([
            apiSaldos('/api/saldos'),
            apiSaldos('/api/saldos/movimientos')
        ]);
        resumenSaldos = resumen;
        pintarSaldos(movimientos);
    } catch (err) {
        console.error(err);
    }
}
window.cargarSaldos = cargarSaldos;

function pintarSaldos(movimientos) {
    const r = resumenSaldos;

    const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    setTxt('saldoAdmin', formatearMoneda(r.admin));
    setTxt('saldoTrabajador', formatearMoneda(r.total_trabajadores));   // total de todos los trabajadores
    setTxt('saldoProveedores', formatearMoneda(r.total_deuda));         // deuda total

    // Selectores
    llenarSelect('proveedorCompra', r.proveedores, 'Seleccionar proveedor',
        p => `${p.nombre} (debes ${formatearMoneda(p.deuda)})`);
    llenarSelect('proveedorPago', r.proveedores, 'Seleccionar proveedor',
        p => `${p.nombre} (debes ${formatearMoneda(p.deuda)})`);
    llenarSelect('trabajadorAjuste', r.trabajadores, 'Seleccionar trabajador',
        t => `${t.nombre} ${t.apellido} (${formatearMoneda(t.saldo)})`);

    // Lista de saldos por proveedor
    const tProv = document.getElementById('tablaSaldosProveedores');
    if (tProv) {
        tProv.innerHTML = r.proveedores.length
            ? r.proveedores.map(p => `
                <tr>
                    <td><strong>${escapar(p.nombre)}</strong></td>
                    <td style="color:${p.deuda > 0 ? '#d32f2f' : '#2e7d32'}; font-weight:bold;">
                        ${formatearMoneda(p.deuda)}
                    </td>
                </tr>`).join('')
            : '<tr><td colspan="2" style="text-align:center;">No hay proveedores registrados.</td></tr>';
    }

    // Lista de saldos por trabajador
    const tTrab = document.getElementById('tablaSaldosTrabajadores');
    if (tTrab) {
        tTrab.innerHTML = r.trabajadores.length
            ? r.trabajadores.map(t => `
                <tr>
                    <td><strong>${escapar(t.nombre)} ${escapar(t.apellido)}</strong></td>
                    <td>${escapar(t.rol)}</td>
                    <td style="font-weight:bold;">${formatearMoneda(t.saldo)}</td>
                </tr>`).join('')
            : '<tr><td colspan="3" style="text-align:center;">No hay trabajadores registrados.</td></tr>';
    }

    // Historial (con enlace al comprobante cuando existe)
    const tbody = document.getElementById('tablaHistorialSaldos');
    if (tbody) {
        tbody.innerHTML = movimientos.length
            ? movimientos.map(m => `
                <tr>
                    <td>${escapar(m.fecha)}</td>
                    <td>${escapar(m.concepto)}${m.comprobante_id
                        ? ` <a href="/api/saldos/comprobante/${Number(m.comprobante_id)}" target="_blank" rel="noopener">📎 Ver comprobante</a>`
                        : ''}</td>
                    <td><strong>${escapar(m.cuenta)}</strong></td>
                    <td style="color:${m.sube ? '#2e7d32' : '#d32f2f'}; font-weight:bold;">${escapar(m.tipo)}</td>
                    <td>${formatearMoneda(m.monto)}</td>
                </tr>`).join('')
            : '<tr><td colspan="5" style="text-align:center;">No hay movimientos registrados.</td></tr>';
    }
}

// Muestra el selector de trabajador solo cuando la cuenta es "trabajador"
function alternarTrabajador() {
    const cuenta = document.getElementById('cuentaAjuste')?.value;
    const caja = document.getElementById('cajaTrabajadorAjuste');
    if (caja) caja.style.display = cuenta === 'trabajador' ? '' : 'none';
}
document.getElementById('cuentaAjuste')?.addEventListener('change', alternarTrabajador);

// ---------- COMPROBANTE: compresión + tarjeta ----------
function pesoLegible(bytes) {
    return bytes >= 1048576
        ? (bytes / 1048576).toFixed(1) + ' MB'
        : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

// Reduce a máx. 1600 px por lado y JPEG; baja calidad/tamaño hasta pesar ≤ ~400 KB
async function comprimirImagen(archivo, maxLado = 1600, maxBytes = 400 * 1024) {
    if (!archivo.type.startsWith('image/')) throw new Error('Selecciona una imagen válida.');

    const url = URL.createObjectURL(archivo);
    let img;
    try {
        img = await new Promise((ok, fallo) => {
            const i = new Image();
            i.onload = () => ok(i);
            i.onerror = () => fallo(new Error('No se pudo leer la imagen.'));
            i.src = url;
        });
    } finally {
        URL.revokeObjectURL(url);
    }

    let escala = Math.min(1, maxLado / Math.max(img.naturalWidth, img.naturalHeight));
    let blob = null;

    for (let intento = 0; intento < 5; intento++) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';                       // PNG con transparencia -> fondo blanco
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        for (let calidad = 0.8; calidad >= 0.45; calidad -= 0.1) {
            blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', calidad));
            if (blob && blob.size <= maxBytes) return blob;
        }
        escala *= 0.8;                                // sigue pesando mucho: reduce dimensiones
    }
    if (!blob) throw new Error('No se pudo comprimir la imagen.');
    return blob;
}

// Tarjeta emergente. Resuelve true si el envío fue exitoso, false si se cancela.
function pedirComprobante({ titulo, resumen, textoBoton, enviar }) {
    return new Promise(resolve => {
        const fondo = document.createElement('div');
        fondo.className = 'cf-fondo';
        fondo.innerHTML =
            '<div class="cf-tarjeta" style="max-width:420px; width:92%;">' +
              '<div class="cf-icono aviso">📎</div>' +
              '<h3>' + escapar(titulo) + '</h3>' +
              '<p>' + escapar(resumen) + '</p>' +
              '<label style="display:block; text-align:left; margin:10px 0 6px; font-weight:bold;">' +
                'Foto del comprobante <span style="color:#d32f2f;">*</span></label>' +
              '<input type="file" class="cmp-archivo" accept="image/*" style="width:100%;">' +
              '<div class="cmp-vista" hidden style="margin-top:10px;">' +
                '<img class="cmp-img" alt="Vista previa del comprobante" ' +
                     'style="max-width:100%; max-height:220px; border-radius:8px;">' +
                '<br><small class="cmp-info" style="opacity:.75;"></small>' +
              '</div>' +
              '<small class="cmp-error" role="alert" style="display:block; color:#d32f2f; min-height:1.2em; margin-top:8px;"></small>' +
              '<div class="cf-botones">' +
                '<button type="button" class="cf-no">Cancelar</button>' +
                '<button type="button" class="cf-si" disabled>' + escapar(textoBoton || 'Confirmar') + '</button>' +
              '</div>' +
            '</div>';
        document.body.appendChild(fondo);

        const $ = s => fondo.querySelector(s);
        const archivo = $('.cmp-archivo'), vista = $('.cmp-vista'), img = $('.cmp-img');
        const info = $('.cmp-info'), err = $('.cmp-error');
        const btnOk = $('.cf-si'), btnNo = $('.cf-no');
        let foto = null, urlVista = null, ocupado = false;

        const cerrar = valor => {
            document.removeEventListener('keydown', alEscape, true);
            if (urlVista) URL.revokeObjectURL(urlVista);
            fondo.remove();
            resolve(valor);
        };
        const alEscape = e => {
            if (e.key === 'Escape' && !ocupado) { e.stopImmediatePropagation(); cerrar(false); }
        };
        document.addEventListener('keydown', alEscape, true);

        archivo.addEventListener('change', async () => {
            const original = archivo.files[0];
            foto = null;
            btnOk.disabled = true;
            err.textContent = '';
            vista.hidden = true;
            if (!original) return;

            info.textContent = '';
            err.textContent = 'Procesando imagen…';
            try {
                foto = await comprimirImagen(original);
                if (urlVista) URL.revokeObjectURL(urlVista);
                urlVista = URL.createObjectURL(foto);
                img.src = urlVista;
                info.textContent = `Original ${pesoLegible(original.size)} → comprimida ${pesoLegible(foto.size)}`;
                vista.hidden = false;
                err.textContent = '';
                btnOk.disabled = false;
            } catch (e) {
                err.textContent = e.message;
            }
        });

        btnOk.addEventListener('click', async () => {
            if (!foto || ocupado) return;
            ocupado = true;
            btnOk.disabled = btnNo.disabled = archivo.disabled = true;
            const textoOriginal = btnOk.textContent;
            btnOk.textContent = 'Enviando…';
            err.textContent = '';
            try {
                await enviar(foto);
                cerrar(true);
            } catch (e) {
                // La tarjeta queda abierta con la foto ya cargada para reintentar
                err.textContent = e.message;
                ocupado = false;
                btnOk.disabled = btnNo.disabled = archivo.disabled = false;
                btnOk.textContent = textoOriginal;
            }
        });

        btnNo.addEventListener('click', () => { if (!ocupado) cerrar(false); });
        fondo.addEventListener('click', e => { if (e.target === fondo && !ocupado) cerrar(false); });
        archivo.focus();
    });
}

function nombreProveedor(idSelect) {
    const sel = document.getElementById(idSelect);
    return (sel.options[sel.selectedIndex]?.text || '').split(' (debes')[0];
}
// ---------- FIN COMPROBANTE ----------

async function enviarSaldo(form, url, cuerpo) {
    try {
        await apiSaldos(url, cuerpo);
        form.reset();
        alternarTrabajador();
        await cargarSaldos();
    } catch (err) {
        await avisarSaldo(err.message);
    }
}

// 1. Compra a crédito a un proveedor (aumenta SU deuda) -> exige comprobante
document.getElementById('formCompraProveedor')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    const form = this;
    const pid = document.getElementById('proveedorCompra').value;
    const concepto = document.getElementById('descCompraProveedor').value.trim();
    const monto = Number(document.getElementById('montoCompraProveedor').value);

    const ok = await pedirComprobante({
        titulo: 'Comprobante de la deuda',
        resumen: `Deuda de ${formatearMoneda(monto)} con ${nombreProveedor('proveedorCompra')}`,
        textoBoton: 'Registrar deuda',
        enviar: foto => {
            const fd = new FormData();
            fd.append('proveedor_id', pid);
            fd.append('concepto', concepto);
            fd.append('monto', monto);
            fd.append('comprobante', foto, 'comprobante.jpg');
            return apiSaldos('/api/saldos/compra-proveedor', fd);
        }
    });

    if (ok) {
        form.reset();
        await cargarSaldos();
    }
});

// 2. Pago a un proveedor (baja SU deuda y descuenta al admin) -> exige comprobante
document.getElementById('formPagoProveedor')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    const form = this;
    const pid = document.getElementById('proveedorPago').value;
    const monto = Number(document.getElementById('montoPagoProveedor').value);

    const ok = await pedirComprobante({
        titulo: 'Comprobante del pago',
        resumen: `Pago de ${formatearMoneda(monto)} a ${nombreProveedor('proveedorPago')}`,
        textoBoton: 'Registrar pago',
        enviar: foto => {
            const fd = new FormData();
            fd.append('proveedor_id', pid);
            fd.append('monto', monto);
            fd.append('comprobante', foto, 'comprobante.jpg');
            return apiSaldos('/api/saldos/pago-proveedor', fd);
        }
    });

    if (ok) {
        form.reset();
        await cargarSaldos();
    }
});

// 3. Ajuste manual (admin o un trabajador en particular)
document.getElementById('formAjusteSaldo')?.addEventListener('submit', function (e) {
    e.preventDefault();
    enviarSaldo(this, '/api/saldos/ajuste', {
        cuenta: document.getElementById('cuentaAjuste').value,
        usuario_id: Number(document.getElementById('trabajadorAjuste')?.value) || null,
        tipo: document.getElementById('tipoAjuste').value,
        monto: Number(document.getElementById('montoAjuste').value),
        concepto: (document.getElementById('descAjuste')?.value || '').trim()
    });
});

alternarTrabajador();