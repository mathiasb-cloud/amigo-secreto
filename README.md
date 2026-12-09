# 🎄 Una Amistad Navideña · Amigo Secreto

Aplicación web para hacer el amigo secreto del grupo.

- **Stack:** Node.js + Express + PostgreSQL, frontend HTML/CSS/JS sin frameworks (carga rapidísimo).
- El sorteo se hace al crear el grupo: un único ciclo aleatorio, así nadie se toca a sí misma.
- Cada persona entra al enlace, elige su nombre y descubre a su amigo secreto con una animación de regalo 🎁.
- **Una sola vez por dispositivo:** se guarda una cookie en el navegador. Una vez que alguien elige un nombre desde su celular, ese celular ya no puede elegir otro (si vuelve a entrar, ve su resultado de nuevo). El nombre elegido queda bloqueado para las demás. Funciona aunque todas estén en el mismo wifi.
- Panel de administración (enlace privado) para ver quién ya participó y **liberar** un nombre si alguien se equivocó. No muestra quién le regala a quién, así la organizadora también puede jugar.

## Desplegar en Render (recomendado: Blueprint)

1. Sube esta carpeta a un repositorio de GitHub:
   ```bash
   git init
   git add .
   git commit -m "Amigo secreto Una Amistad Navideña"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/una-amistad-navidena.git
   git push -u origin main
   ```
2. En [Render](https://dashboard.render.com): **New + → Blueprint** → conecta el repositorio.
3. Render lee `render.yaml` y crea la web + la base de datos PostgreSQL. Pulsa **Apply**.
4. Cuando termine, abre la URL `https://una-amistad-navidena.onrender.com` (o la que te asigne), escribe los nombres y pulsa **Hacer el sorteo**.
5. Comparte el enlace de participantes por WhatsApp y guarda el enlace de administración.

> Las tablas se crean solas al arrancar; no hay que ejecutar nada en la base de datos.

### Despliegue manual (sin Blueprint)

1. **New + → PostgreSQL** (plan Free). Copia la *Internal Database URL*.
2. **New + → Web Service** → tu repo. Build: `npm install`, Start: `npm start`.
3. Variables de entorno: `DATABASE_URL` = la URL interna del paso 1. Opcional: `IP_SALT` = cualquier texto aleatorio (se usa para el hash del dispositivo).

## Ejecutar en local

```bash
npm install
DATABASE_URL=postgres://localhost:5432/amigo_secreto npm run dev
```

Abre http://localhost:3000

## Notas

- **Plan gratuito de Render:** el servicio "se duerme" tras 15 minutos sin visitas; la primera visita después puede tardar ~30 segundos. La base de datos gratuita de Render caduca a los 30 días, suficiente para la temporada navideña.
- **Por dispositivo = por navegador:** si alguien abre el enlace en modo incógnito u otro navegador, se le trata como dispositivo nuevo. Igual no puede robar un nombre ya elegido, porque cada nombre solo se puede elegir una vez.
- Si alguien borra los datos del navegador y pierde su resultado, libera su nombre desde el panel de administración para que lo vuelva a elegir.
