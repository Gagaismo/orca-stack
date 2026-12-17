# Manual de uso de orca-stack

Este manual cuenta cómo se usa orca-stack día a día: qué hace cada comando, mod y skill, cuándo conviene usarlo y cuándo no, qué pasa en los bordes y cómo se opera y se arregla. No repite el setup: para instalar y configurar un proyecto, seguí la [guía de setup](guia-setup.md). Para el detalle de cada instalación y de cada clave de configuración, el [README](../README.md).

Versión de referencia: `orca-stack v0.29.0`. Lo que se mergee después de ese tag lleva la marca **`[solo en main]`** y se lista en la [sección 7](#7-qué-hay-solo-en-main): todavía no está publicado en un release, así que con `npx github:Gagaismo/orca-stack#v0.29.0` no lo vas a tener. Para usarlo, corré el CLI desde un checkout de `main` (`node bin/orca-stack.mjs <comando>`) o esperá al próximo release.

## Contenido

1. [Qué es y para qué sirve](#1-qué-es-y-para-qué-sirve)
2. [Los roles: `main`, worker y revisor](#2-los-roles-main-worker-y-revisor)
3. [Casos de uso: dónde sí y dónde no](#3-casos-de-uso-dónde-sí-y-dónde-no)
4. [Funcionalidades](#4-funcionalidades)
   - [4.1 Comandos del CLI](#41-comandos-del-cli)
   - [4.2 El ciclo de una tanda](#42-el-ciclo-de-una-tanda)
   - [4.3 Los mods de Claude Code](#43-los-mods-de-claude-code)
   - [4.4 Las skills que instala](#44-las-skills-que-instala)
   - [4.5 Configuración en tres capas](#45-configuración-en-tres-capas)
   - [4.6 Perks y marchas](#46-perks-y-marchas)
   - [4.7 Modos `multiagente` y `un-agente`](#47-modos-multiagente-y-un-agente)
   - [4.8 Review, rebote y merge](#48-review-rebote-y-merge)
   - [4.9 Arena y swarm](#49-arena-y-swarm)
   - [4.10 El chequeo de `## Evidencia` en CI](#410-el-chequeo-de--evidencia-en-ci)
   - [4.11 La verificación formal de `rebote`](#411-la-verificación-formal-de-rebote)
5. [Casos borde](#5-casos-borde)
6. [Manejo: operación y problemas](#6-manejo-operación-y-problemas)
7. [Qué hay solo en `main`](#7-qué-hay-solo-en-main)

---

## 1. Qué es y para qué sirve

orca-stack instala y mantiene el **stack de agentes** que se usa con [Orca](https://github.com/stablyai/orca): una política de trabajo (el contrato), skills propias, wrappers de proveedores (`claude`, `codex`, `agy`), Pi con Gentle Shell y ocho mods de Claude Code. Además trae comandos para despachar tickets a agentes, pedir reviews, relanzar autores y vigilar una tanda de PRs.

Lo esencial en tres líneas:

- **Una sesión orquesta** (`main`): planifica, despacha, vigila, revisa que se cumplan las condiciones y mergea. No implementa tickets.
- **Los workers implementan**, cada uno en su worktree, con un brief generado desde el ticket.
- **Un agente distinto revisa** (o un subagente de contexto limpio en modo `un-agente`), y la CI es la que cuenta para lo mecánico.

El contrato completo vive en `assets/stack/CONTRATO.md` y `init` lo copia al `AGENTS.md` de cada proyecto. Lo que solo usa `main` (el Ciclo de `main`, el Modo `un-agente`, el Despacho, sus Permisos y su parte de Arena y swarm) vive en `assets/stack/MAIN.md`, que `global` instala en `~/orca/stack/MAIN.md`; el contrato deja en esas secciones una línea que apunta ahí y le pide a `main` leerlo entero. Así el bloque que cargan todos los workers y revisores queda por debajo de 24 KiB. Este manual explica cómo se usa; si hay una diferencia, manda el contrato.

## 2. Los roles: `main`, worker y revisor

El rol lo da el **checkout**, no el agente. Se compara `git rev-parse --git-dir` con `git rev-parse --git-common-dir`:

| Situación | Rol | Qué hace |
| --- | --- | --- |
| Iguales y en la rama `ramaBase` | Sesión de **`main`** | Orquesta, despacha, mergea, integra `GLOSSARY.md` y los ADRs. Nunca implementa tickets ni revisa PRs |
| Iguales pero en otra rama | `main`, sin mergear | Igual que `main`, pero no mergea hasta volver a `ramaBase` |
| Distintos, nombre del worktree empieza con `revision` | **Revisor** | Revisa un PR con el formato `## BLOQUEA` / `## SUGERENCIAS` |
| Distintos, cualquier otro nombre | **Worker** | Implementa el ticket de su brief, de punta a punta |

Reglas que sostienen todo lo demás:

- Una sola sesión de `main` por repo: todas las sesiones y los workers usan la misma cuenta de `gh`, así que el assignee de un issue es el cerrojo contra despachar dos veces.
- Nadie revisa su propio PR, y un worktree de ticket nunca revisa.
- Solo `main` ofrece el setup (`orca-setup`); un worker que lo encuentra pendiente sigue con su brief.

## 3. Casos de uso: dónde sí y dónde no

### Dónde sí conviene

| Situación | Por qué |
| --- | --- |
| Un repo en GitHub con tickets que se pueden escribir con reglas verificables, trabajado con Orca | Es el caso para el que está hecho: `despachar`, `revisar`, `rebote` y `vigilar` necesitan `gh`, Orca y issues |
| Varios tickets independientes en paralelo (una tanda) | Cada worker tiene su worktree y su brief; `vigilar` te resume la tanda con un solo Monitor |
| Querés que lo escrito por un agente lo revise otro de otra familia de modelos | El contrato y `revisar` lo imponen; `orca-stack estado` lista en `falta` los PRs de rutas de `riesgo` sin esos reviews |
| Trabajás con uno o más agentes worker (`pi`, `agy`, `codex`) y necesitás controlar cuota y a quién se despacha | `agentes.usa`, `agentes.preguntarAntes` y `guardia.bloquear` (el roster puede ser solo `pi`) |
| Trabajás solo con un agente pero querés el mismo método (ODD, tickets con `## Reglas`, review de contexto limpio) | Modo `un-agente` |
| Querés que un cambio de proceso quede en un PR y no en la cabeza de alguien | El contrato viaja en `AGENTS.md` y lo lee cualquier agente |

### Dónde no

| Situación | Por qué no |
| --- | --- |
| Un repo chico o descartable, de una sola vez | El setup (`orca-setup`, `AGENTS.md`, `.orca-stack*.json`) cuesta más que el trabajo. Un agente suelto alcanza |
| Un repo sin GitHub | `despachar` lee y asigna issues con `gh`; `revisar`, `rebote` y `vigilar` leen PRs con `gh`. El contrato da por hecho issues, PRs y `Closes #` |
| Sin Orca instalado | El despacho crea worktrees con `orca worktree create` y lanza el agente en una terminal de Orca. `global` solo detecta Orca, no lo instala |
| Una tarea exploratoria sin criterio de aceptación | El método parte de tickets con `## Reglas`; sin reglas no hay qué probar ni qué revisar |
| Si necesitás supervisar cada paso de cada worker | Cada worker corre supervisado en el Run de Orca de `main`, pero `main` solo se entera de cómo terminó (`worker-terminado`); no lee sus terminales |
| Equipos que no quieren que un bloque de contrato entre en su `AGENTS.md` | `init` lo escribe ahí; sin él, la metodología no llega al proyecto (`global` no instala texto de metodología) |

## 4. Funcionalidades

### 4.1 Comandos del CLI

`orca-stack <comando> [opciones]`, o `npx github:Gagaismo/orca-stack#v0.11.0 <comando>`. `-h` / `--help` funciona en cada comando y `-v` imprime la versión. Un comando desconocido o una opción desconocida salen con código 2; un error del comando, con código 1.

| Comando | Para qué | Dónde se corre |
| --- | --- | --- |
| `global` | Instalación a nivel usuario, idempotente, con respaldo | Cualquier carpeta |
| `init` | Cablea el proyecto actual (`AGENTS.md`, `CLAUDE.md`, `.orca-stack*.json`) e instala el lint | Dentro de un repo git |
| `doctor` | Verifica la instalación con sondeos reales | Idealmente la raíz del proyecto |
| `remove` | Deshace lo que instaló `global` | Cualquier carpeta |
| `despachar` | Despacha un ticket a un agente | Checkout principal (sesión de `main`) |
| `revisar` | Despacha el review de un PR a otro agente | Checkout principal |
| `rebote` | Relanza al autor de un PR bloqueado, con CI roja o en conflicto con la base | Checkout principal |
| `brief-revision` | Worktree y brief de review para un subagente (modo `un-agente`) | Checkout principal |
| `vigilar` | Monitor de una tanda de PRs | Checkout principal |
| `estado` | Qué le falta a cada PR para el paso 7, de solo lectura (con `--json`, la atestación) | Checkout principal |
| `limpiar` | Cierra terminales y saca worktrees de PRs mergeados o cerrados | Checkout principal |
| `lint` | Revisa el repo contra su Baseline (`long-file`, `wide-directory`) y, en JS/TS, Go, Python y Shell, los comentarios, los ciclos de módulos (`module-cycle`) y el diseño (`tangle`, `field-leak`, `shallow-module`) | Dentro de un repo git (también la CI y el hook `pre-push`) |
| `novedades` | Precheck de una automatización de Orca que sondea GitHub: sale con 1 si no hay nada nuevo | Dentro del clon que sondea |
| `planificar` | Abre una sesión de planificación interactiva en su propio worktree `docs/<slug>` | Checkout principal |
| `sesiones` | Lista sesiones recientes de Claude, Pi y agy (entrada de `/retro`) | Cualquier carpeta |

**Opciones generales.** `--dry-run` muestra cada acción sin escribir nada (vale en `global`, `init`, `remove`, `despachar`, `revisar`, `rebote`, `brief-revision`, `reanudar`, `vigilar` y `limpiar`). `--help` por comando da el detalle.

#### `global`

```bash
orca-stack global --dry-run          # mirá qué va a hacer
orca-stack global --humano "Ana"     # cómo te nombran los mods
orca-stack global --skip-pi          # sin tocar Pi
orca-stack global --force            # reemplaza archivos tuyos que se llamen igual (con respaldo)
orca-stack global --limpiar-sdd      # respalda y mueve restos SDD conocidos
```

Instala política, wrappers, skills, mods, Pi, el comando `orca-stack` y el registro `~/.orca-stack/state.json`. Cada archivo que modifica se respalda antes en `~/.orca-stack/backups/<fecha>/`. Una segunda corrida no cambia nada ni genera respaldos nuevos. El detalle de qué va dónde está en el [README](../README.md#qué-instala).

Si `~/AGENTS.md` tiene un bloque orca-stack (lo deja `init` cuando git resuelve la raíz del proyecto al home, por ejemplo si el home es un repo), `global` lo reemplaza por un puntero corto a `~/orca/stack/ORCA-STACK.md` y `ROLE-BRIEFS.md`, con respaldo. Pi carga cada `AGENTS.md` de los ancestros y el `~/CLAUDE.md` que deja `init` lo importa en Claude, así que esa copia llegaba a cada sesión junto con la del repo y quedaba vieja. Un repo con su propio bloque recibe el contrato una sola vez; uno sin bloque conserva el puntero a la política. El texto fuera de los marcadores queda igual, byte por byte, y sin bloque `global` no crea ni toca `~/AGENTS.md`.

#### `init`

```bash
cd mi-proyecto
orca-stack init --dry-run
orca-stack init
```

Agrega el bloque `<!-- orca-stack:begin -->` … `<!-- orca-stack:end -->` a `AGENTS.md` (con el contrato completo) y uno corto con `@AGENTS.md` a `CLAUDE.md`; crea `.orca-stack.json` y `.orca-stack.local.json` si faltan y agrega este último a `.gitignore`. No pisa configuración existente.

También crea `orca.yaml` y `.worktreeinclude` si faltan; si ya existen, no los toca y dice `ya existe, no se toca`. orca-stack commitea los suyos.

- `orca.yaml`: Orca corre `scripts.setup` en cada worktree nuevo apenas lo crea. El comando sale del lockfile del repo (en ese orden si hay más de uno): `package-lock.json` → `npm install`, `pnpm-lock.yaml` → `pnpm install --frozen-lockfile`, `yarn.lock` → `yarn install --frozen-lockfile`; si no encuentra ninguno de los tres, no escribe script de setup y deja un aviso que los nombra. No prende `worktree.sharedDirectories` (un `node_modules` compartido por symlink): un worker que cambia dependencias se las cambiaría a los demás. Orca lee `orca.yaml` de la rama de la que parte el worktree, así que rige recién después de mergearlo. Si en Settings → Repository ya tenías el setup como comando local, poné Command source & orca.yaml en `orca.yaml only`: con `Run both`, el `npm install` corre dos veces.
- `.worktreeinclude`: los archivos locales ignorados por git que Orca copia a cada worktree nuevo, en rutas literales (Orca saltea los globs y las negaciones con un aviso). Lista `.orca-stack.local.json`; nunca pongas secretos ahí. Una ruta que no existe en una máquina simplemente no se copia.

`init` también instala [`orca-stack lint`](#lint) en el repo que cablea, con cinco piezas. Escribe cada una solo si falta, nunca pisa lo que el repo ya tiene y dice, por pieza, si la escribió o la salteó y por qué:

- La clave `lint` en `.orca-stack.json`: `{"enabled": true, "comentarios": {"alcance": "repo"}}`, el lint prendido con la regla de los comentarios sobre todo el repo. Si ya hay una clave `lint`, aunque sea `{"enabled": false}`, no se toca. Para esto solo cuenta la de `.orca-stack.json`, no la de `.orca-stack.local.json`: una clave `lint` que vive solo en la local no impide agregarla, y al correr `orca-stack lint` la capa local sigue ganando. Si `.orca-stack.json` no es JSON válido, `init` no lo toca, nombra el archivo y el error y sale con 1. Agregarla no cambia el resto del archivo y deja un respaldo. Con `lint.enabled` en `false`, `orca-stack lint` imprime una línea que dice que está apagado y en qué archivo, sale con 0 y no escribe nada (tampoco con `--sembrar`).
- `.github/workflows/orca-stack-lint.yml`, un workflow nuevo con un job `orca-stack-lint` que corre `npx --yes github:Gagaismo/orca-stack#v<versión> lint`. No se crea si el archivo ya existe o si otro workflow de `.github/workflows/` ya tiene un job `orca-stack-lint` o un paso que corre `orca-stack lint` (o `bin/orca-stack.mjs lint`), como el job `lint` de orca-stack; `init` nunca edita tus workflows.
- `.githooks/pre-push`, el aviso temprano: corre `orca-stack lint` (o el mismo `npx`) antes de cada push.
- `CODING_STANDARDS.md`, con la tabla de la regla de los comentarios igual a la de orca-stack. Si el archivo ya existe no se toca; si no tiene la tabla, `init` avisa que le falta la regla.
- `.orca-stack-baseline.json`, sembrada con las violaciones actuales de los archivos trackeados más los que escribió `init` (y la Baseline misma), así que el job queda en verde después de commitear lo que escribió `init`. Con `lint.enabled` en `false` no se crea. Si ast-grep no está disponible (no está instalado o la plataforma no tiene un binario fijado), `init` saltea la Baseline con el motivo y el arreglo a mano: correr `orca-stack lint --sembrar` donde haya ast-grep y volver a correr `init`, o poner `lint.enabled` en `false`. En ese caso sale con 0, y como sin Baseline no crea el workflow (el job fallaría con las violaciones que ya hay), lo saltea también hasta que una corrida encuentre la Baseline.

Si una escritura falla (por ejemplo, un archivo `.github` en el camino), `init` sigue con las demás piezas, nombra la que no escribió con el error y sale con 1; otra corrida completa lo que falta sin duplicar nada. Una segunda corrida no cambia nada. `init` solo escribe los archivos: commitearlos y abrir el PR en cada repo es otro paso.

`core.hooksPath`: si no está puesto, `init` pregunta en una terminal interactiva antes de correr `git config core.hooksPath .githooks`. Si decís que no, o la corrida no es interactiva y no pasaste `--activar-hook`, no lo cambia e imprime ese comando para activarlo a mano. Con `--activar-hook` lo pone sin preguntar. Si ya apunta a `.githooks` no hace nada; si apunta a otro lado nunca lo pisa, ni con `--activar-hook`: llamá a `.githooks/pre-push` desde tus hooks. Si `.git/hooks` ya tiene hooks propios (cualquier archivo que no sea `*.sample`, por ejemplo de husky v4 o pre-commit), tampoco lo cambia ni pregunta, ni con `--activar-hook`, porque esos hooks dejarían de correr: llamá a `.githooks/pre-push` desde tu `.git/hooks/pre-push`. Con `--dry-run` muestra qué escribiría y no escribe nada.

#### `doctor`

```bash
orca-stack doctor            # con sondeos de red
orca-stack doctor --offline  # sin login de Pi ni gh auth status
orca-stack doctor --skip-pi
```

Sale con código 1 si hay una falla (`✖`); los avisos (`⚠`) no cambian el código. Mirá la sección [6](#6-manejo-operación-y-problemas) para leer sus resultados.

#### `remove`

```bash
orca-stack remove --dry-run
orca-stack remove            # deshace global
orca-stack remove --with-pi  # además desinstala lo de Pi que instaló global (Pi incluido, si lo instaló global)
```

Borra lo que `global` creó, restaura lo que había reemplazado, saca las entradas de `CLAUDE_CODE_PLUGIN_DIRS` y deja los respaldos. Sin `~/.orca-stack/state.json` dice que no hay nada que deshacer. Si editaste `~/.orca-stack/config.json`, se conserva.

#### `despachar`

```bash
orca-stack despachar 12 agy --dry-run
orca-stack despachar 12 agy
orca-stack despachar 12 codex --dry-run
orca-stack despachar 12 pi --perfil-pi opus-sonnet       # sin perfil (flag o agentes.pi.perfil), pi se niega
orca-stack despachar 12 agy --nota "Leé docs/adr/0007 antes de tocar el parser."
```

Agentes válidos: `pi`, `agy`, `codex`. `claude` ya no es un agente worker (ADR 0006): `despachar` y `revisar` con `claude` se niegan antes de tocar nada con `✖ claude ya no es un agente worker (ADR 0006): despachá a pi, agy o codex.`, si `agentes.usa` todavía incluye `claude`, `doctor` avisa (`warn`) que se ignora y `estado` nunca lo propone como revisor. Orden de lo que hace:

1. Se niega si estás en un worktree, si el setup está pendiente, si `modo` es `un-agente`, si el agente no está en `agentes.usa`, si tiene una regla `guardia.bloquear` vigente, si está en `agentes.preguntarAntes` sin `--confirmado`, si el issue está cerrado o ya tiene assignee, o si ya hay un worktree o un agente vivo para ese ticket.
2. Hace `git fetch origin` y comprueba que **cada ruta que cita el brief exista** en `origin/<ramaBase>` y no esté ignorada por git. Si falta una, aborta sin asignar ni crear nada.
3. Asigna el issue (el assignee es el cerrojo: no lo asignes a mano), crea el worktree con `orca worktree create` (enlazado al issue), marca su tarjeta de Orca con el comentario `#<n> dispatched to <agente>` y el estado `in-progress` (`orca worktree set --worktree path:<ruta> --comment … --workspace-status in-progress --json`; si falla, avisa en una línea y sigue), escribe el brief en `~/orca/briefs/`, lanza el agente en una terminal de Orca y (con `codex` supervisado, tras esperar a que `orca terminal show` reconozca al agente; si no lo reconoce a tiempo, falla sin `worker-start`, suelta el issue y lista worktree, brief y terminal para evitar duplicados en un reintento) lo arranca con `orca orchestration worker-start` como worker supervisado del Run ligado a la sesión de `main` (`orca orchestration run-current`, o `run-create` si no hay uno), con el brief como spec. Si un comando de `orca orchestration` falla, imprime el error de Orca y le saca el assignee al issue para que no quede asignado sin worker. El worker termina con `worker_done`: `ok`, o `partial` con el texto de su `Diagnóstico:`.
4. Imprime `Rama: <rama>` con el nombre que devolvió Orca.
5. Lee la pantalla tres veces (pausas de 5 segundos, salvo con pi) y falla ante un mensaje de cuota o si el último renglón no vacío volvió al prompt de PowerShell. Ante la cuota, si Orca tiene otra cuenta del mismo agente, primero la selecciona, imprime `cuenta cambiada: <agente> <de> → <a>` y relanza una sola vez (ver [cuentas de Orca](#cuentas-de-orca-ante-la-cuota)). Con agy, antes de mandar el brief cierra con Esc un aviso `esc to dismiss` (el banner `Auto is now the default agent mode` o el splash `Introducing Gemini 4 Hydrogen`), hasta 3 veces con 2 segundos entre intentos, y manda solo a un prompt `>` vacío; si Orca frena el envío con `agent_prompt_blocked` (la pantalla de confianza de la carpeta, que la lectura de pantalla a veces no muestra), confirma la carpeta con un Enter y reintenta, hasta 3 veces; si igual no llega, falla con `agy no recibió el brief. Pegá en la terminal <handle> esta línea: Read and follow the brief in <ruta>` y una segunda línea `Causa:` con el motivo de Orca (#357). En `despachar` el envío es `orca orchestration worker-start`: si Orca lo sigue frenando, falla con `orca orchestration worker-start falló: <motivo de Orca>` y le saca el assignee al issue.

Pi se lanza como TUI interactiva, como los demás agentes, con el brief como primer mensaje: `pi --no-skills --skill <skills de gentle-pi> --session-id <id> --no-approve --exclude-tools ask_user_choice,ask_user_question`. En `revisar` y `planificar` el brief va al final de esa línea (`"<brief>"`); en `despachar`, `rebote` y `reanudar` se lo da `orca orchestration worker-start` y la línea no lo lleva. Orca lo muestra en su tarjeta con los mismos estados que claude y codex, y un turno que espera una verificación en segundo plano sigue cuando esta termina. Nada espera a una persona: quedan afuera las herramientas de diálogo y `--no-approve` saltea el aviso de confianza del proyecto. En vez de leer la pantalla, el comando espera la sesión nueva de Pi en ese worktree y se niega si no aparece. Si no aparece y el brief quedó escrito en la entrada de pi sin enviar (por ejemplo `[paste #1 +180 lines]`), manda un solo Enter a esa terminal y vuelve a esperarla; si sigue sin aparecer, se niega con el mismo mensaje y el `term_<id>` de la terminal, sin un segundo Enter. Con la entrada vacía no manda nada; pero si pi quedó en `waiting for input` con la entrada vacía y sin sesión nueva, lo lanza una vez más: en `revisar` y `planificar` cierra esa terminal (`orca terminal close --terminal <handle>`) y repite la misma línea; en `despachar`, `rebote` y `reanudar` detiene ese dispatch con `orca orchestration worker-stop --dispatch <id>` y relanza la misma tarea en una terminal nueva con `orca orchestration worker-start --task <id> --retry-of <dispatch>` (si el `worker-stop` o ese `worker-start` fallan, se niega nombrando la terminal y el error, sin otro lanzamiento), y el marcador (`Rebote:` y los demás) se publica solo después del lanzamiento que arrancó. Si la segunda también queda vacía, se niega con `No observé una sesión nueva de Pi después del lanzamiento` y el `term_<id>` de la segunda terminal, que queda abierta, sin publicar marcador. Después lee esa sesión hasta tres veces, con pausas de 5 segundos, esperando la primera respuesta de Pi: si es un error `Failed to authenticate` (por ejemplo, un token vencido en la carpeta de `agentes.pi.claudeConfigDir`), falla con esa línea y el `CLAUDE_CONFIG_DIR` usado, y no imprime `✔ pi despachado`. Los briefs de pi (ticket, revisión y rebote) agregan una regla que los demás agentes no reciben: el proceso termina con el turno, los trabajos en segundo plano mueren con él, y toda verificación corre en primer plano y termina antes del commit y el push.

El modelo de cada agente sale de `agentes.modelos` de tu config personal. agy, sin modelo configurado para el modo que se lanza (implementar o revisar), arranca con `--model gemini-4-neon-high` (Gemini 4 Neon (High)) en `despachar`, `revisar`, `rebote` y `reanudar`; un modelo en `agentes.modelos.agy` pisa ese default. claude y codex sin modelo configurado arrancan sin `--model`. El default no cambia la familia de agy, que sigue siendo `gemini`.

Con `pi`, `--perfil-pi <nombre>` fija el perfil de modelos de gentle-pi para ese worktree (los perfiles viven en `~/.pi/gentle-ai/profiles.json`); la clave `agentes.pi.perfil` lo fija para todos los despachos a pi y el flag gana.

#### `revisar`

```bash
orca-stack revisar 15 pi --dry-run
orca-stack revisar 15 agy --nota "Mirá con cuidado la migración."
```

Igual que `despachar`, para un review: crea el worktree `revision-<pr>-<agente>` parado en la rama del PR. Se niega si el PR no trae la línea `Implementador: <agente>`, si el revisor es el implementador, o si los dos corren modelos de la misma familia (sale de `agentes.modelos`; pi y claude sí se revisan entre sí).

Con `--rutas <a,b>` (rutas separadas por coma) pide un review solo de esas rutas: el brief suma `## Partial review by design` y le pide al revisor listar en `## Cobertura` lo que leyó (`Leído:`) y cada otra ruta del PR (`Sin leer:`). Todo review lleva `## Cobertura`; uno que deja sin leer una ruta de `riesgo` es parcial y no cuenta para el paso 7 por esa ruta, y uno que se declara parcial sin `## Cobertura` no cuenta. En un PR de más de 700 líneas cambiadas, el brief pide revisar por capas, primero las rutas de `riesgo`.

Si ya existe ese worktree porque el PR rebotó o porque se cortó antes de entregar el brief, `revisar` lo reutiliza: se niega si hay un agente trabajando, cierra sola las terminales en `done` y las shells vacías de ese worktree (y dice cuáles cerró), exige que el árbol esté limpio y que el HEAD anterior sea alcanzable desde el head del PR. Rechaza si el PR ya tiene publicado un review o comentario de ese revisor (`Revisor: <agente>` y `Commit: <sha>`) sobre el mismo head (salvo con `--rutas`, que lanza el review de esas rutas sobre ese head en el mismo worktree), si el worktree tiene cambios o commits locales, o si el perfil de Pi no coincide. Si no hay review publicado sobre el mismo head, relanza en el lugar como primera ronda; en una segunda ronda sobre un head nuevo, el brief fija el commit anterior como base para que el reviewer lea solo el delta y el review previo se archiva con ese SHA. Con `--rutas` sobre el mismo head, el brief no pide delta sino las rutas de `## Partial review by design`, y si ya hay un review archivado con ese SHA (por ejemplo, después de una ronda con `--rutas`), el nuevo se archiva con un sufijo (`.2`, `.3`…) sin pisar los anteriores. `--dry-run` muestra el caso sin cambiar el worktree ni los archivos.

#### `rebote`

```bash
orca-stack rebote 15 --dry-run
orca-stack rebote 15 --continuar
orca-stack rebote 15 --rdd risk,reliability
orca-stack rebote 15 --nota "El segundo hallazgo es de interpretación: no lo toques, lo decide el humano."
```

Relanza al autor (línea `Implementador:`) en el worktree existente de la rama del PR. Exige un review bloqueante vigente o checks fallidos sobre el head, un worktree limpio y detenido en ese commit. Si el worktree está limpio y solo está atrás del head (por ejemplo, después de `gh pr update-branch`), lo adelanta con `git merge --ff-only <sha>` y lo dice en una línea; si tiene commits que no están en el head, se niega. Con `--dry-run` igual trae la rama (`git fetch`, que solo toca las referencias remotas) para comprobarlo, pero no adelanta nada. Publica `Rebote: <sha>` (review) y/o `Rebote CI: <sha>` (CI roja); cada contador cuenta SHAs distintos. Los rebotes de CI 1 y 2 no piden nada más; el tercero y el cuarto exigen en el PR un comentario que empieza con `Diagnóstico: main`, con una línea `Commit: <sha>` igual al `headRefOid` y una `Siguiente hipótesis:` que no está vacía ni dice `ninguna`, publicado después del último `Rebote CI:`; esa hipótesis viaja en el brief de CI. Un diagnóstico sobre un head anterior no cuenta. Hay hasta cuatro rebotes de CI: el quinto se niega. Un rebote de CI rechazado no publica marcador ni lanza nada, e imprime una sola línea con la condición que falló: `rebote: falta un Diagnóstico de main sobre <sha> para el rebote de CI <k>`, `rebote: el Diagnóstico de main sobre <sha> no trae una Siguiente hipótesis` o `rebote: tope de 4 rebotes de CI alcanzado en el PR #<n>`. Un rebote por review imprime y publica además `Ronda: <n>`, una línea debajo de `Rebote: <sha>` en el mismo comentario: `n` es la cantidad de SHAs distintos de los `Rebote:` anteriores del PR, sin contar el head actual, más uno, así que el primer rebote por review es `Ronda: 1` y relanzar el mismo head no abre una ronda nueva. `Rebote CI:` y `Rebote conflicto:` no suman rondas, y un rebote solo de CI o solo por conflicto no publica `Ronda:`. Desde la ronda 2, `rebote` imprime una línea que recuerda la señal del contrato (la segunda ronda de review con bloqueos o el segundo bounce del mismo hallazgo piden un swarm de diagnóstico); no la publica en GitHub y no frena el rebote. El brief de un rebote por review le pide al autor, para cada hallazgo, nombrar su clase de defecto, corregir todas las instancias de esa clase en el diff y no solo la línea señalada, y decir en su comentario del PR qué otras instancias revisó; los briefs solo de CI o solo por conflicto no lo llevan. El rebote por review se cuenta por el `Commit:` de cada review: solo cuentan los bloqueos sobre el head actual, así que un head que avanzó desde el último `Rebote:` rebota si tiene un review bloqueante propio, y un review de un head anterior no rebota nada. Publica el marcador después de lanzar al autor; si `gh pr comment` falla, lo reintenta hasta 3 intentos, con unos segundos entre uno y otro, y avisa cada intento fallido en una línea. Si los 3 intentos fallan, sale con código 1 e imprime, en este orden: que el autor ya está relanzado, las líneas exactas del marcador, el archivo del marcador y el comando `gh pr comment <pr> --body-file <archivo>`, que `main` tiene que correr antes de cualquier otro rebote o merge de ese PR (sin el marcador, el próximo `rebote` no ve este). Un PR en conflicto con la base (`mergeable: CONFLICTING`) también rebota, aunque no tenga bloqueos y su CI esté verde, falte o siga pendiente (GitHub no corre los workflows de `pull_request` mientras hay conflicto): el brief suma una sección `## Merge conflict` con la rama base, los pasos (`git fetch origin`, `git merge origin/<base>`, nunca rebase ni force push), los archivos en conflicto y los commits de la base que los tocaron, y el comando publica `Rebote conflicto: <sha>`. Ese contador es propio: no gasta el rebote de review ni los de CI, y un segundo rebote por conflicto sobre el mismo head se niega. Con la mergeabilidad todavía en cálculo (`UNKNOWN`) se niega y pide repetir; un PR que solo está atrás (`BEHIND`) sin conflicto se niega y apunta a `gh pr update-branch <n>`. El brief de rebote autoriza además al autor a editar el cuerpo del PR (`gh pr edit <pr> --body-file <file>`, únicamente el cuerpo) para resolver fallas que están solo en el cuerpo sin generar un commit vacío. Detalle de los rechazos en [Casos borde](#5-casos-borde).

`rebote` (también con `--rdd` y `--continuar`) arranca al autor como worker supervisado del Run de Orca ligado a `main`, por el mismo camino que `despachar` (reusa el Run ligado o crea uno con `orca orchestration run-create`): abre la terminal del agente sin el brief y se lo entrega `orca orchestration worker-start --spec-file <brief> --task-title "#<issue> <agente> rebote #<pr>"`; nada se tipea en la terminal. Así el autor le pregunta a `main` con `orca orchestration ask`, nunca con un comentario en el PR, y `vigilar` lo avisa con `consulta #<issue> <agente> <message_id>`. El issue del título sale del primer `Closes #<n>` del cuerpo del PR; si no hay, del sufijo numérico de la rama (`Gagaismo/orca-stack-419-alcance` da `#419`); si tampoco, del número del PR. Si `worker-start` falla, sale con el error de Orca y no publica ningún marcador. Con pi, si queda en `waiting for input` con la entrada vacía, detiene ese dispatch con `orca orchestration worker-stop` y lo lanza una vez más en la misma tarea con `worker-start --task <id> --retry-of <dispatch>`.

Como `revisar`, `rebote` cierra solo las terminales en `done` y las shells vacías del worktree del autor y se niega solo con un agente trabajando. Con `agentes.<agente>.rddConsentimiento` en `"politica"` (por defecto), `despachar`, `rebote` y `reanudar` escriben el consentimiento de RDD en el git dir del worktree; ver [4.5](#45-configuración-en-tres-capas).

Con `--continuar` retoma al autor de un rebote que se cortó antes de pushear (por ejemplo, sin cuota): exige que el último marcador `Rebote*` (`Rebote:`, `Rebote CI:` o `Rebote conflicto:`) sea del head actual, que no haya un agente vivo y que exista el brief del rebote; acepta el worktree sucio (un merge en curso sigue en curso), relanza con ese brief y una línea al frente, no publica marcador ni suma a los límites e imprime `Continúo el rebote de <sha> de <agente>.`. Solo pi retoma la misma sesión (`--session-id`, guardado junto al brief); claude, codex y agy arrancan una sesión nueva con el mismo brief. Si el autor sigue sin cuota, falla con la hora de reset que leyó y no reintenta. No acepta `--nota`.

Con `--rdd <lentes>` (con `agentes.pi.review: "rdd"` en la config, o cuando el roster activo no tiene otro agente de otra familia, y un PR de pi) le pide a pi un review RDD de su propio PR: de 1 a 4 lentes distintas entre `risk`, `resilience`, `readability` y `reliability`. No exige bloqueos ni CI roja, usa el brief `brief-rdd.md` (completar las líneas `Tier:`, `reviewDue:` y `Risk:` de `## Merge Danger` si faltan, correr RDD sobre el head con esas lentes, a lo sumo una corrección acotada y publicar `Revisor: pi (RDD: <lentes>)`, `Commit: <sha>`, `## BLOQUEA` y `## SUGERENCIAS`), no publica marcador `Rebote*` sino `RDD: <sha> (<lentes>)`, el pedido de `main` sin el que `orca-stack estado` no cuenta el review: un comentario aparte que empieza con esa línea, y el review cuenta solo si se publicó después. Si el RDD se detiene por presupuesto de contexto (`lens_context_budget_exceeded` o `correction_context_budget_exceeded`), el brief le pide a pi un comentario cuya primera línea es `RDD fuera de presupuesto: <sha> (<motivo>)`; si nombra el head y se publicó después del pedido `RDD:` sobre ese head, `orca-stack estado` acepta en su lugar, también en una ruta de `riesgo`, un review limpio de un agente del roster de otra familia distinta de la de pi, como en un PR de pi sin modo RDD. Su brief y su sesión van aparte (`-rdd`), así que un `--continuar` posterior retoma el rebote por hallazgos. Se niega con un PR de otro agente, sin la clave (cuando hay otro agente de otra familia en el roster), con lentes desconocidas o repetidas, con `--continuar` o si ya hay sobre el head un review RDD de pi con ese pedido.

#### `brief-revision`

```bash
orca-stack brief-revision 15 --modelo claude-sonnet-5-5
```

Solo para el modo `un-agente`: crea un worktree detached en el head del PR y un brief UTF-8; imprime además la ruta donde el subagente escribe el review (`~/orca/briefs/<repo>-revision-<pr>-subagente.review.md`). `--modelo` es obligatorio.

#### `reanudar`

```bash
orca-stack reanudar 42 https://github.com/Gagaismo/orca-stack/issues/42#issuecomment-123 --dry-run
```

Si Orca todavía muestra el turno en `done`, comprueba en `orca orchestration worker-list` que su dispatch no esté cerrado (por ejemplo tras `worker_done` failed): si sigue abierto, reanuda el TUI con una sola línea que apunta a la respuesta (con pi, solo si la pantalla muestra su prompt en reposo `╭─ ✿ ───╮`); si el dispatch ya cerró, abre un dispatch nuevo (`#<n> <agente> reanudado`) en esa terminal con `worker-start` en lugar de mandar una línea que caería en `consumer_fenced`, o se niega indicando cerrar la terminal y volver a reanudar. Si el agente salió y Orca ya no lo lista ni hay terminal de worker, identifica el mismo agente desde la línea de implementador del brief original y lo relanza en el worktree existente. El relanzamiento siempre es supervisado, así el worker tiene buzón para preguntarle a `main` con `orca orchestration ask`, y cae en uno de tres casos. Si el Run de `main` tiene una tarea `#<n> <agente>` en `ready` (su dispatch se cerró), arranca un dispatch nuevo sobre ella con `orca orchestration worker-start --run <run> --task <task_id> --terminal <handle>`, sin crear otra tarea: Orca le entrega el brief una sola vez y la URL del comentario va sola, en su propia línea; si ese `worker-start` falla, imprime el error de Orca y la terminal nueva, sale con código distinto de cero y no relanza otra vez. Sin Run, o sin esa tarea en el Run, crea la tarea supervisada `#<n> <agente>` por el mismo camino que `despachar` (reusa el Run ligado a `main` o lo crea con `orca orchestration run-create`): `orca orchestration worker-start --spec-file <brief> --task-title "#<n> <agente>"`, con la URL al principio del brief. Si la tarea `#<n> <agente>` sigue en `dispatched` (Orca todavía no cerró el dispatch del worker que salió), crea una tarea supervisada nueva, `#<n> <agente> reanudado`, y lo relanza ligado a ella; `vigilar` reconoce ese título. Si el `worker-start` de una tarea nueva falla, sale con el error de Orca y código distinto de cero, y deja el worktree del issue como estaba. Con pi, si queda en `waiting for input` con la entrada vacía, detiene ese dispatch con `orca orchestration worker-stop` y lo lanza una vez más sobre la misma tarea (`worker-start --task <id> --retry-of <dispatch>`), como `despachar` y `rebote`. Con `--dry-run` imprime esos comandos con el prefijo `[simulación] ` y no ejecuta ninguno. Se niega si Orca informa un estado de agente desconocido o si queda una terminal de worker que no muestra un shell prompt mientras Orca no lista su agente. También se niega sin enviar el brief si Codex muestra su menú de actualización: elegí una opción en la terminal y relanzá con la misma respuesta de `main`. Rechaza un PR abierto, un worktree sucio, más de un agente vivo o una respuesta que no sea un comentario real de la cuenta del stack o del humano. Con varios agentes en `done` en el worktree, elige el del registro de worker más reciente (no los de review); si ninguno coincide, se niega y nombra las terminales: `--terminal <handle>` elige cuál reanudar. Si ya intentó usar el mismo comentario, informa la hora registrada y no reenvía ni relanza: comprobá primero el agente y su terminal; si el intento no llegó, publicá una nueva `Respuesta de main:` y usá su URL. `--confirmado` habilita relanzar agentes de `preguntarAntes` solo después del OK humano; Si no hay ningún worktree ligado a `#<n>` y existe exactamente un worktree de review `revision-<pr>-<agente>`, `reanudar <pr> <url>` reanuda o relanza a `<agente>` en ese worktree con la URL del comentario, sin supervisión en el Run (como `revisar`); si hay más de un worktree de review para el mismo PR, se niega nombrando todos y no relanza nada. Los worktrees de issue mantienen su comportamiento habitual. `--dry-run` no escribe ni envía nada.

#### `vigilar`

```bash
orca-stack vigilar 41 42 43                 # el Monitor de la tanda
orca-stack vigilar 41 42 43 --una-vez       # una consulta y sale
orca-stack vigilar 41 42 --cada 30          # cada 30 segundos (por defecto 60)
orca-stack vigilar --merge-de-main 57       # registra que main está por mergear #57
```

Pensado para correr bajo el Monitor: **stdout lleva solo eventos, uno por línea; todo diagnóstico va a stderr**.

| Evento | Significa |
| --- | --- |
| `pr-abierto #<n> PR #<pr> <sha>` | Un PR del issue, visto por primera vez |
| `ci-verde #<n> PR #<pr> <sha>` | Todos los checks del head terminaron en verde |
| `ci-verde-retenido #<n> PR #<pr> <sha>: <agente> <estado>` | CI está verde, pero el worker sigue vivo; esperá a que termine antes de mergear |
| `ci-roja #<n> PR #<pr> <sha>: ...` | Un check terminado falló o venció; uno por corrida, también si un `gh run rerun --failed` vuelve a fallar en el mismo head |
| `ci-cancelada #<n> PR #<pr> <sha>: <check>=CANCELLED, ...` | No hay una corrida más nueva que reemplace a la cancelada y ninguna falla real previa en la corrida la explica; revisá la causa y re-ejecutá con `gh run rerun <run> --failed` |
| `diagnostico #<n> <agente>` | Un comentario `Diagnóstico: <agente>` en el issue o PR, con `Causa:`, `Probado:` y `Siguiente hipótesis:`; main actúa según la causa |
| `review-publicado #<pr> <agente> <sha> bloquea=<n>` | Un comentario de review con `Revisor:` y `Commit:`; cuenta los hallazgos numerados de `## BLOQUEA` |
| `head-nuevo #<pr> <sha>` | Cambió el head de un PR ya observado |
| `pr-en-conflicto #<n> PR #<pr> <sha>` | El PR quedó en conflicto con la base (`mergeable: CONFLICTING`) y GitHub no le corre la CI; uno por head, también con el worker vivo (el autor puede estar resolviéndolo). Corré `orca-stack rebote <pr>` una vez que el worker se detuvo: con el agente vivo, `rebote` se niega |
| `pr-mergeado #<n> PR #<pr> <sha>` | Se mergeó y `main` no registró ese merge |
| `pr-cerrado #<n> PR #<pr>` | Se cerró sin mergear |
| `worker-terminado #<n> <agente> ok\|partial` | El worker de ese ticket mandó `worker_done` al buzón del Run de `main`: `ok` si terminó bien; `partial` si terminó con un `Diagnóstico:` o escaló. `vigilar` lee el buzón sin consumirlo y reconoce la tarea por su título `#<n> <agente>`, también con el sufijo ` rebote #<pr>` o ` reanudado` de un relanzamiento; sin Run ligado, vigila solo GitHub |
| `worker-sin-reporte #<n> <agente>` | Orca avisó que el worker de ese ticket paró sin reportar (escalación con `stopReason` `finished`), el worker no mandó `worker_done` y su tarea ya no está `dispatched`. Mientras la tarea sigue `dispatched` (por ejemplo, el worker espera a sus subagentes) no emite nada, y nunca `worker-terminado`; se avisa una sola vez, también tras reiniciar `vigilar` |
| `consulta #<n> <agente> <message_id>` | El worker supervisado de ese ticket preguntó con `orca orchestration ask`. `main` responde las preguntas de ejecución con `orca orchestration reply --id <message_id> --body <respuesta>`; las de producto e interpretación van al humano con `orca orchestration gate-create --task <task_id> --question <pregunta> --options <json_array>`, y si la respuesta cambia una regla del ticket, `main` la publica también en GitHub como `Respuesta del humano:` (o `Respuesta de main:` si el cambio es suyo). Un cambio de reglas publicado después del despacho (`Respuesta de main:` o `Respuesta del humano:`) le llega al worker supervisado por el buzón del Run: `orca orchestration send --to dispatch:<id> --subject "<issue>: reglas cambiadas" --body "<url-del-comentario>"`. |
| `worker-detenido #<n> <agente>: <motivo>` | Worker sin PR detenido: `cuota — <línea>`, `volvió al shell` o `terminó sin abrir un PR` (termina con la última línea no vacía de su pantalla, hasta 200 caracteres); cubre a todos los agentes, incluido `pi` |
| `cuenta cambiada: <agente> <de> → <a>` | Después de un `worker-detenido` por cuota: `vigilar` seleccionó otra cuenta de Orca del mismo agente (ids de cuenta, nunca emails). Reanudá al worker con `orca-stack reanudar` |
| `cuenta no cambiada: <agente> — <error>` | `orca account list` o `select` falló: el agente queda sin cuota como siempre |
| `worker-trabado #<n> <agente>: <motivo>` | Pantalla sin cambios por 30 minutos mientras está `working`, o por 4 minutos en otro estado sin PR (termina con la última línea no vacía, hasta 200 caracteres); cubre a todos los agentes, incluido `pi` |
| `vigilar-ciego: <error>` | Tres vueltas seguidas sin poder leer GitHub (una vez por corte; nunca dice "no hay PRs") |
| `tanda-cerrada #<n> #<m>...` | Terminaron todos los items; sale con 0 |

Un PR es del issue por su referencia de cierre, por la rama del worktree de este repo enlazado al issue, o por una línea `Closes #<n>` en su cuerpo; nunca por adivinar el nombre de la rama. Con el PR abierto, `vigilar` sigue leyendo el worker del worktree enlazado al issue o, si no hay uno, el de la rama del PR. Un `ci-verde-retenido` mantiene visible que el autor todavía trabaja; el primer poll después de que termine emite `ci-verde`. Un issue cerrado sin PR cuenta como terminado. Lo emitido queda en `<git-common-dir>/orca-stack/vigilar.json`: si rearmás con los mismos argumentos, retoma sin repetir.

Cuando el Monitor vence o lo parás, `vigilar` sale solo en menos de 5 segundos, con el `gh` o el `orca` que estuviera corriendo, y lo dice en stderr: vigila el proceso que lo lanzó (en Git Bash, el `bash` del Monitor, no el stub de `sh` que sobrevive). Un poll lento nunca lo hace salir.

`--merge-de-main <pr>` existe porque todas las sesiones comparten la cuenta de `gh`: un merge de `main` se ve igual que uno del humano. `main` lo corre justo antes de cada `gh pr merge <pr>` (y otra vez tras `gh pr update-branch`); registra el head en `<git-common-dir>/orca-stack/vigilar-merges.json` y un merge de ese head visto dentro de los 30 minutos no emite `pr-mergeado`. Sale sin imprimir nada.

#### Cuentas de Orca ante la cuota

Cuando un worker se detiene por cuota (en `despachar` o en el `worker-detenido … cuota` de `vigilar`) y el agente es claude, codex o agy (`antigravity` en Orca), el stack corre `orca account list --agent <proveedor> --json`; si hay otra cuenta del mismo agente que no se agotó, la elige con `orca account select --agent <proveedor> --account <id> --json` y lo informa con `cuenta cambiada: <agente> <de> → <a>`. Nunca cambia de agente, nunca agrega cuentas ni lee credenciales, y guarda solo ids en `<git-common-dir>/orca-stack/cuentas.json`. Una sesión viva conserva su cuenta, así que el worker se relanza: `despachar` lo relanza una vez en la misma corrida, y después de `vigilar`, `orca-stack reanudar <issue> <url-del-comentario>` lo relanza (no le manda una línea a la sesión pausada) aunque el worktree esté sucio. Dos workers del mismo agente que se cortan juntos hacen un solo `select`: el segundo se reanuda en la cuenta ya elegida. Un episodio de cuota empieza con el primer corte del agente y dura 5 horas; dentro de él cada cuenta agotada no se vuelve a elegir. Si no queda otra cuenta, si la nueva también se agota, con pi, o si `list` o `select` fallan (se imprime `cuenta no cambiada: <agente> — <error>`), todo sigue como antes: agregá la regla `guardia.bloquear` y despachá a otro agente.

#### `estado`

```bash
orca-stack estado              # cada PR abierto sobre ramaBase, una línea por PR
orca-stack estado 57 --json    # la atestación de un PR
```

No cambia nada en GitHub. Lee cada PR una vez (`gh pr view <n> --json number,headRefOid,headRefName,body,comments,reviews,files,statusCheckRollup,baseRefName,mergeable,state,url`) y dice qué le falta para el paso 7 de `MAIN.md` sobre su head actual: (a) un review sin bloqueos de alguien que no sea el `Implementador:`, o `Verificado por main:` / `Decidido por main:`, o en modo RDD un review RDD pedido con `RDD:` o un `Sin review:` con `## Evidencia`; (b) que esos comentarios nombren `Commit:` igual al head (el sha puede ir entre backticks); salvo en rutas de `riesgo`, un `Sin review:` o un review RDD, un comentario de (a) sobre su primer padre cuenta en un solo nivel si `gh api repos/<owner>/<repo>/commits/<head>` muestra un merge verificado de `web-flow` (como tras `gh pr update-branch`; si `gh api` falla, no aplica y lo informa en `falta`); (c) cada check en `SUCCESS`, `SKIPPED` o `NEUTRAL` y ninguno pendiente; (d) en una ruta de `riesgo`, los reviews que exige el paso 6 de `MAIN.md`. Un review con `## Cobertura` cuenta solo si ninguna ruta de `Sin leer:` es de `riesgo`. Con `migraciones` en la config, cada migración que agrega el PR tiene que tener un número mayor que la más alta de `origin/<base>`; si no, imprime el comentario en formato de review que `main` publica con `gh pr comment <n> --body-file <archivo>` para rebotarlo con `orca-stack rebote <n>`. Sin `--json` imprime `#<pr> <issue> <implementador> head=<sha7> ci=<green|red|pending> review=<quién@sha|missing|stale> riesgo=<yes|no> falta=<...>`; si nombrás uno o más PRs (`estado <n>`), por cada check fallido cuyo job ya terminó lee su log (`gh api repos/<owner>/<repo>/actions/jobs/<job_id>/logs`) y lista debajo del check hasta 10 nombres de `Failed tests:` (si hay más, `… y <k> más`), aunque otros jobs del run sigan pendientes, sin imprimir el log, omitiendo los jobs sin `Failed tests:` y mostrando `(no se pudo leer el log del job <job_id>)` si falla la lectura (sin argumentos, `estado` no lee logs). Con `--json`, `{"pr","head","ok","falta","merge"}` con un PR pedido o un arreglo con varios (`merge` copia la clave `merge` de la config sin juzgarla), sumando `"checks":[{"name","failedTests","failedTestsMore"?} | {"name","error"}]` solo cuando algún check fallido de un PR nombrado tiene `Failed tests:` o su log no se pudo leer. Sale con 0 solo si todos están `ok`. `main` lo corre en cada evento del Monitor y al empezar cada turno; con `ok`, mergea con `gh pr merge <n> --merge --match-head-commit <head>`, y con un `main` de Gentle Shell la guardia previa a la entrega corre ella misma `orca-stack estado <n> --json` antes de dejar pasar ese comando. Lo único que escribe es la tarjeta de Orca: si un PR abierto tiene un worktree de este repo en su rama y la tarjeta todavía no está enlazada a ese PR, corre `orca worktree set --worktree path:<ruta> --pr <n> --workspace-status in-review --json`; una segunda corrida no manda nada. Si esa llamada falla, avisa en una línea por stderr y la salida y el código no cambian.

#### `limpiar`

```bash
orca-stack limpiar --dry-run
orca-stack limpiar
```

Para cada worktree de este repo (salvo el checkout principal) cuyo PR se mergeó o se cerró, buscado por su rama o por su nombre `revision-<pr>-<agente>`, cierra sus terminales (`orca terminal close --worktree path:<ruta> --all`), marca su tarjeta de Orca como `completed` (`orca worktree set --worktree path:<ruta> --workspace-status completed --json`; si falla, avisa en una línea y sigue) y lo saca (`orca worktree rm --worktree path:<ruta>`, sin `--force`). Un worktree que omite conserva su tarjeta. Los workers nunca tocan la tarjeta: la lleva `main`. Nunca toca ramas remotas. Omite e informa los worktrees con cambios sin commitear o con un agente trabajando. Es idempotente: una segunda corrida no saca nada. `main` lo corre después de cada merge (paso 9).

#### `lint`

```bash
orca-stack lint             # revisa el repo contra la Baseline
orca-stack lint --sembrar   # una vez, al prender el lint: anota las violaciones que ya existen
```

Revisa cada archivo trackeado del repo; nunca los sin trackear ni los que ignora `.gitignore` (por ejemplo `node_modules/`). Tiene dos reglas, para cualquier lenguaje:

- `long-file`: un archivo de más de 2000 líneas es una violación (cuentan las líneas en blanco, los comentarios y los tests; exactamente 2000 pasa).
- `wide-directory`: un directorio con más de 15 entradas es una violación (exactamente 15 pasa). Cuentan sus archivos trackeados y sus subdirectorios con algún archivo trackeado; no cuentan los ignorados, los sin trackear ni un directorio vacío, y `node_modules/` nunca cuenta. La raíz del repo es `./`.

Cada violación nueva sale en una línea que nombra la regla, el archivo o directorio, la cantidad y qué hacer, por ejemplo `long-file test/foo.mjs: 2345 líneas (máximo 2000) — dividí el archivo` o `wide-directory src/: 37 entradas (máximo 15) — agrupá los archivos relacionados en subdirectorios`.

En los archivos JS/TS (`.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx`, `.mts`, `.cts`), Go (`.go`), Python (`.py`) y Shell (`.sh`, `.bash`) aplica también la parte mecánica de la regla de los comentarios de [`CODING_STANDARDS.md`](../CODING_STANDARDS.md#qué-revisa-el-lint) ([ADR 0002](adr/0002-deprecate-ponytail-adopt-comment-rule.md)):

- `comment-excuse`: `TODO`, `FIXME`, `HACK` o `XXX` en mayúsculas (un "todo" en castellano no cuenta), o "hack", "workaround", "temporary" (salvo "temporary file", "temporary directory" y parecidos), "for now", "shortcut:" o "upgrade when". Acción: borralo y abrí un issue para arreglar la implementación.
- `comment-tautology`: solo los casos claros, un comentario corto de una línea que repite la sentencia que sigue, como `// increment i` arriba de `i++` (en Go también un doc comment que solo repite el nombre de la función, como `// Foo does foo.` arriba de `func Foo`). Acción: borralo.
- `comment-stale`: un comentario que nombra una llamada `fooBar()` que no está definida ni importada en el archivo; un identificador entre backticks nunca se marca. Acción: borralo.

Un comentario que cita un issue (`#123` o `owner/repo#123`), un ADR (`ADR 0002`) o un link a `docs/adr/0002-…` es un Decision Record y pasa; un "ver el ADR" sin número no. Nunca se marcan los shebangs, los encabezados de licencia, las directivas (`eslint-…`, `@ts-…`, `prettier-ignore`, `c8 ignore`…, `//go:build`, `//go:generate`, `//nolint`, `# shellcheck disable=…`, `# type: ignore`, `# noqa`, `# -*- coding: … -*-`), el comentario de paquete de Go estilo `golint` (`// Package foo …` pegado sobre `package foo`), los docstrings de Python, el JSDoc con tags de tipo (`@type`, `@param`…) ni un `//` dentro de un string. La ubicación es la función, el método o la clase/tipo que contiene el comentario (o la declaración que le sigue), o `<módulo>`, sin números de línea: `comment-excuse src/x.mjs:foo() (Excuse) — borralo y abrí un issue para arreglar la implementación`. Las reglas de Go, Python, Shell y JS/TS corren solo cuando el repo tiene archivos de ese lenguaje; Markdown y los demás lenguajes no dan hallazgos de comentarios.

En JS/TS, Go, Python y Shell, `module-cycle` marca los módulos que se importan en círculo: `a.mjs` importa `b.mjs` y `b.mjs` importa `a.mjs`, o `a → b → c → a`, es una violación; una cadena `a → b → c` no. En JS/TS cuentan `import … from './x'`, `import './x'`, `export … from './x'` y `require('./x')` con un string; no cuentan `import type` ni `export type … from` de TypeScript, ningún `import()` dinámico, los paquetes (`node:fs`, nombres de npm) ni un especificador que no resuelve a un archivo revisado, que se ignora sin error. Un especificador relativo resuelve al archivo exacto, o con `.mjs`, `.js`, `.cjs`, `.ts`, `.tsx`, `.mts`, `.cts` o `.jsx`, o a `/index` con esas extensiones. Si el archivo exacto no existe, un `.js` resuelve a su hermano `.ts` o `.tsx`, un `.mjs` a `.mts` y un `.cjs` a `.cts`, como hace TypeScript; cuando el `.js` existe, gana el archivo real (#450). En Go trabaja a nivel de paquete dentro del módulo de `go.mod` (un repo con archivos `.go` sin `go.mod` no produce fallas, y un paquete de test externo `package x_test` queda separado). En Python sigue imports relativos y absolutos entre los módulos propios del repo. En Shell sigue únicamente `source` y `.` hacia archivos relativos del repo (saltea rutas absolutas, `$PATH` y rutas con variables). Un ciclo son los módulos que se alcanzan entre sí (o un archivo que se importa a sí mismo) y sale en una línea, como un recorrido cerrado que pasa por todos sus módulos y empieza y termina en el menor: `module-cycle src/a.mjs → src/b.mjs → src/a.mjs — dale una dirección a los módulos`.

En esos mismos archivos JS/TS hay tres chequeos de diseño más, portados de [deslop-please](https://github.com/deterministic-machines/deslop-please) 0.1.4 (licencia MIT, `Copyright (c) 2026 Deterministic Machines, Inc.`). deslop-please lee en Rust, con rust-analyzer, el grafo de qué cosas conocen a cuáles; acá ese grafo sale de ast-grep y de un análisis en Node, sin dependencias nuevas (#421). Sus definiciones, textuales (`src/lint/tangles.rs`, `src/lint/leaks.rs`, `src/lint/shallow.rs` y `src/lint/mod.rs`):

> `tangle`: things that know each other in a circle, written in more than one module, or more of them than a reader holds in mind. Where a tangle is written is its members' homes and the modules of the references that tie it, so moving an `impl` block or lifting a member into the parent module's file changes nothing.

> `field-leak`: code that works on a field of a type it is not part of. A struct guards its fields when it keeps at least one of them to itself and has a method of its own with a `self` parameter, not a wrapper, that uses them. A marker field, a `PhantomData`, holds nothing to keep and plays no part. Then each of its fields that an outsider writes, borrows, indexes or calls a method on, directly or through a getter or setter, is known outside it. Reading a value is no leak, with or without a getter: a copy of a field, or a borrow of plain data. Whoever reads a value depends on what it is, not on how the struct keeps it. Neither is calling a method that passes the call on to a field, whose callers never see the field. Its insiders are its own definition and methods, wherever their `impl` blocks are, and the things in its tangle. Visibility keywords play no part.

> `shallow-module`: a crate, or a module with child modules, that shows more functions than a reader holds in mind, at least as many as it hides, and a list that long: more things, or more functions of one thing. […] It shows those that code outside it uses, through wrappers; code is outside by its function's home, or by its module where no function holds it.

> What a reader can hold in mind at once: seven (Miller, "The Magical Number Seven, Plus or Minus Two", 1956).

Adaptadas a JS/TS:

- Una **cosa** es una clase, una función exportada o un objeto de módulo: una declaración `class` (o `const X = class …`), una función del nivel del módulo (`function f` o `const f = () => …`) que se exporta, o un `const`/`let` del nivel del módulo cuyo valor es un objeto literal. No son cosas los métodos (son de su clase), las funciones anidadas, las variables con otros valores (strings, números, llamadas), los tipos de TypeScript ni los imports. Una función del nivel del módulo que no se exporta es un ayudante: lo que nombra cuenta como nombrado por quien la usa, pero no se cuenta ni sale en el reporte. Un **módulo** es un archivo; para `shallow-module`, un directorio con un `index.*` es un solo módulo con los archivos de adentro.
- Una cosa conoce a otra cuando su código la nombra: por su nombre en el mismo archivo, por un import con nombre o default (`import { Timers } from './timers.mjs'`), por `ns.Timers` de un `import * as ns`, o a través de un `export … from` o un `export * from`. Una referencia que no se puede resolver (un acceso dinámico `ns[clave]`, un `import()` calculado, un paquete, un archivo que no existe, un `require`) se saltea y nunca hace fallar la corrida. Sin un analizador de tipos, un nombre local que tapa a una cosa del módulo cuenta como esa cosa.
- `tangle`: cosas que se conocen en círculo, escritas en más de un módulo, o más de 7 en un mismo círculo. `class Tasks` en `kernel.mjs` llama a `Timers` de `timers.mjs`, que vuelve a llamar a `Tasks`: es una violación. Un círculo de 7 cosas o menos dentro de un solo módulo pasa. En JS/TS dos módulos solo se conocen importándose, así que un `tangle` entre módulos viene siempre con su `module-cycle`. Sale como `tangle src/kernel.mjs:Tasks, src/timers.mjs:Timers: 2 cosas en 2 módulos (máximo 7 cosas en un solo módulo) — ¿cuál es la capa de abstracción buscada? ¿Qué módulo va en qué capa?`.
- `field-leak`: código de afuera de una clase que escribe uno de sus campos, modifica lo que guarda (le escribe una propiedad o un índice, o lo incrementa) o le llama un método (`queue.items.push(x)` desde otro módulo), cuando la clase se guarda al menos un campo que nadie de afuera toca y que usa un método suyo que no es el constructor. Leer un valor (`const n = queue.size`) no es una fuga, y llamar un método de la clase que le pasa la llamada al campo (`queue.push(x)`) tampoco. Los campos son los que declara el cuerpo de la clase (`items = []`, `#limit = 3`) y los que la clase usa como `this.x`, sin sus métodos, getters ni setters. Sin tipos, el lint solo sabe que una variable es de una clase cuando el mismo archivo la crea con `const queue = new Queue()`, con la clase del archivo o importada; un parámetro o un `this.queue` no se resuelve y se saltea. Sale una línea por campo: `field-leak src/queue.mjs:Queue.items: se trabaja fuera de Queue en 1 lugar de 1 módulo (src/app.mjs; máximo 0), y Queue se guarda #limit — ¿por qué existe este campo? ¿Cuáles son sus patrones de uso? ¿Se puede esconder detrás de una interfaz angosta?`.
- `shallow-module`: un módulo que muestra más de 7 funciones que usa código de afuera y al menos tantas como esconde (`BREAK_EVEN = 1` de deslop-please). Sus funciones son las del nivel del módulo, exportadas o no (los métodos no cuentan); muestra las que nombra código de otro módulo y esconde las demás. `app.mjs` llama a 9 de las 15 funciones de `store.mjs`: es una violación. Un módulo que muestra 3 y esconde 12 pasa. Sale como `shallow-module src/store.mjs: muestra 9 de 15 funciones (s1, s2, …, s9) y esconde 6 (máximo 7 mostradas, o más escondidas que mostradas) — ¿por qué existen estas funciones? ¿Cuáles son sus patrones de uso? ¿Se pueden esconder detrás de una interfaz angosta?`.

Las preguntas de cada reporte vienen de la guía de deslop-please para agentes: "`module-cycle` & `tangle`: what is the indented layer of abstraction? Which module should be at which layer?" y "`field-leak` & `shallow-module`: Why we have these fields/functions at all? What are the patterns of use? Can they be hidden behind a narrow interface?".

En **Go** (#422) y **Python** (#423) corren los mismos tres chequeos con definiciones adaptadas:

- **Go** (paquete = módulo, struct/tipo o función exportada = cosa; las entradas de Baseline usan ruta de paquete + símbolo, como `pkg/queue` + `Queue.Items` o `pkg/ring:F1`): `field-leak` marca código de otro paquete que escribe un campo exportado de un struct que tiene métodos que lo usan (leerlo o escribirlo desde el mismo paquete no es fuga); `tangle` y `shallow-module` aplican los mismos umbrales (`7` cosas y `BREAK_EVEN = 1`) sobre paquetes y tipos.
- **Python** (archivo o paquete con `__init__.py` = módulo, clase o función pública del nivel del módulo = cosa; las funciones con `_` inicial son ayudantes): `tangle`, `field-leak` (usando `self.<campo>` en métodos fuera de `__init__`) y `shallow-module` siguen las mismas reglas que JS/TS.
- **Shell** no tiene definiciones para `tangle`, `field-leak` ni `shallow-module`: esos chequeos no corren sobre Shell y no producen nada.

Los comentarios y los imports se leen con ast-grep 0.51.3 ([ADR 0003](adr/0003-ast-grep-for-lint.md)), fijado por versión y sha256 en Windows x64 y Linux x64. Viene como dependencia opcional y lo instala `npm ci` en la instalación de orca-stack (sin `--omit=optional`); `ORCA_STACK_AST_GREP` apunta a otro binario, que también se verifica. Si el repo tiene algún archivo JS/TS, Go, Python o Shell y ast-grep falta, tiene otra versión o su checksum no coincide, el lint sale con 1 nombrando la versión fijada y nunca corre un binario sin verificar ni pasa en silencio. Un repo sin archivos de esos lenguajes no lo necesita.

El alcance de las reglas de comentarios sale de `lint.comentarios.alcance` en la configuración de tres capas ([4.5](#45-configuración-en-tres-capas)):

```json
{
  "lint": {
    "comentarios": { "alcance": "diff" },
    "lenguajes": { "python": "warning" },
    "excluir": ["vendor/**", "third_party/"]
  }
}
```

- `lint.comentarios.alcance`: con `"repo"` (por defecto) revisa los comentarios de todo el repo contra la Baseline. Con `"diff"` solo marca los comentarios que tocan una línea que el cambio agrega respecto del merge-base de `HEAD` con `ramaBase` (o `origin/<ramaBase>` si la rama local no está), con los cambios sin commitear de archivos trackeados incluidos: una violación que ya existía en una línea sin cambios no sale, y las entradas de comentarios de la Baseline no se evalúan (ninguna sale vencida). `long-file`, `wide-directory`, `module-cycle`, `tangle`, `field-leak` y `shallow-module` funcionan igual en los dos modos. Un valor distinto de `"repo"` o `"diff"`, o un `ramaBase` que falta, no se encuentra o no tiene merge-base con `HEAD` (por ejemplo en un clon shallow), falla con 1 y un mensaje que nombra la clave o la rama.
- `lint.lenguajes`: marca las reglas de cada lenguaje (`js`, `go`, `python`, `shell`) como `"blocking"` o `"warning"`. Un lenguaje en `"warning"` imprime sus hallazgos con prefijo `warning: ` y sale con 0 incluso con violaciones nuevas. Por defecto, `js`, `go` y `shell` son `"blocking"`, y `python` es `"warning"` cuando ningún workflow de `.github/workflows/` corre sus suites de Python (`pytest`, `python -m unittest`, `tox`, `nox`), y `"blocking"` en caso contrario. Un lenguaje o modo desconocido falla con 1 nombrando `lint.lenguajes`.
- `lint.excluir`: lista de patrones glob de rutas excluidas (por ejemplo `["vendor/**", "third_party/"]`). Los archivos que coinciden con alguno de esos globs nunca se revisan por ninguna regla (`long-file`, `wide-directory`, comentarios ni chequeos estructurales) ni entran a la Baseline (tampoco con `--sembrar` ni con `init`). Una exclusión nunca oculta archivos fuera de su glob, y un glob que no coincide con nada no es un error. Un valor que no sea una lista de textos no vacíos falla con 1 nombrando `lint.excluir`.

Con `lint.enabled` en `false` el lint está apagado: imprime una línea que dice que está apagado y en qué archivo de la configuración, sale con 0 y no escribe nada, tampoco con `--sembrar`. Sin la clave, o con `true`, revisa como siempre; otro valor falla con 1 nombrando la clave.

La **Baseline** es `.orca-stack-baseline.json`, en la raíz del repo y commiteada: la lista de las violaciones que ya existían, con un mismo formato para todas las reglas (`{"version":1,"entries":[{"rule","file","location","fingerprint"}]}`) y sin números de línea. Una violación coincide con una entrada de su regla por archivo o, si el archivo se movió sin cambios, por su fingerprint (el de `long-file` sale del contenido entero del archivo, así que dos archivos que solo comparten el encabezado no se confunden; un archivo que se movió y cambió cuenta como violación nueva y entrada vencida). La entrada de `wide-directory` es la regla y la ruta del directorio (`"location":"directory"`, y su fingerprint sale de la ruta): sale de la Baseline solo cuando el directorio baja a 15 entradas o menos, y renombrar un directorio ancho da una violación nueva con la ruta nueva y una entrada vencida con la vieja. Cada entrada cubre una sola violación: una copia en otro archivo es una violación nueva. Una entrada de comentario guarda como `location` el símbolo que lo contiene y como `fingerprint` el del texto del comentario: dos comentarios de una misma función son dos entradas, mover la función dentro del archivo o a otro sigue coincidiendo, y borrar el comentario deja su entrada vencida. La entrada de `module-cycle` es el conjunto de sus módulos, no números de línea: `{"rule":"module-cycle","file":"src/a.mjs","location":"cycle","fingerprint":"sha256:…","members":["src/a.mjs","src/b.mjs"]}`, con `file` el primero de `"members"` y el fingerprint sacado de esas rutas ordenadas. Un ciclo coincide con toda entrada que tenga a todos sus módulos: si se achica (menos módulos, todos de la entrada) sigue pasando, y un ciclo con un módulo que no está en ninguna entrada es nuevo. La entrada vence solo cuando ningún ciclo actual contiene dos o más de sus módulos (o uno que se importa a sí mismo), aunque el ciclo pase por módulos que no están en la entrada: cortar un import mientras otro camino los sigue uniendo en un ciclo la mantiene, y en ese caso el ciclo con el módulo nuevo sale como violación nueva sin que la entrada venza. Una entrada de `module-cycle` sin `"members"` como lista de rutas es una Baseline mal formada. La entrada de `tangle` tiene la misma forma, con sus cosas como `archivo:nombre` en `"members"` (`{"rule":"tangle","file":"src/kernel.mjs","location":"tangle","fingerprint":"sha256:…","members":["src/kernel.mjs:Tasks","src/timers.mjs:Timers"]}`), y coincide, se achica y vence con las mismas reglas que `module-cycle`; sin `"members"` también es una Baseline mal formada. La de `field-leak` es la clase y el campo (`"location":"Queue.items"`, con el fingerprint de ese texto) y la de `shallow-module` es el módulo (`"file":"src/store.mjs"` o `"lib/"`, `"location":"module"`, con el fingerprint de la ruta): coinciden una a una como las demás y vencen cuando su violación desaparece. Una entrada cuya violación ya no está en ningún archivo del repo está **vencida**: el lint falla, la nombra y pide sacarla a mano, porque una corrida normal nunca reescribe la Baseline. Sin Baseline, toda violación es nueva; una Baseline mal formada falla nombrando el archivo y no se toca.

Sale con 0 y una línea `lint OK` cuando toda violación tiene su entrada y ninguna entrada está vencida; si no, con 1 y el reporte. `--sembrar` agrega a la Baseline cada violación actual sin entrada y después revisa como siempre: es idempotente (una segunda corrida no cambia nada) y nunca saca entradas.

En orca-stack, el job `lint` de la CI forma parte de `ci-ok` y es el chequeo que cuenta. El hook `.githooks/pre-push` corre el lint antes de cada push como aviso temprano; se activa por clon con `git config core.hooksPath .githooks` (si ya tenés hooks propios en `.git/hooks`, llamá a `.githooks/pre-push` desde el tuyo en vez de cambiar `core.hooksPath`). `git push --no-verify` lo saltea y la CI sigue igual.

#### `novedades`

```bash
orca-stack novedades            # precheck de una automatización que sondea este clon
orca-stack novedades tarde      # con nombre, si varias automatizaciones sondean el mismo clon
```

Es el `--precheck` de las automatizaciones de Orca que sondean GitHub cada pocos minutos: Orca corre el precheck antes de cada corrida programada y, si sale con algo distinto de 0, registra la corrida como `skipped_precheck` sin lanzar el agente (el límite es `--precheck-timeout`, 60 segundos por defecto; **Run now** y `orca automations run` se lo saltean). Hace una sola llamada a `gh` (`gh api graphql`: el issue y el PR actualizados más recientes, y el head y el estado de CI de cada PR abierto) y ningún agente, y compara la respuesta con la de su última corrida, guardada en `<git-common-dir>/orca-stack/novedades.json`. Sale con 1 si no cambió nada; con 0 si hay novedades (un comentario, un issue o un PR nuevo, un push, un cambio en el estado de CI de un PR abierto) o si es la primera corrida. Si no puede saberlo (`gh` sin red o sin login, o colgado más de 20 segundos, una respuesta rara, fuera de un repo git, un argumento o una opción de más), sale con 0 y lo dice en stderr, así el agente corre y lo informa en vez de saltearse para siempre. `<nombre>` guarda aparte la última corrida de cada automatización que sondea el mismo clon (por defecto, `default`).

Una automatización de sondeo del stack, cada 30 minutos sobre el checkout principal, se crea así:

```bash
orca automations create --name "orca-stack: sondeo" --workspace path:<clon> --provider claude --prompt "<qué revisa la pasada>" --trigger "*/30 * * * *" --precheck "orca-stack novedades"
```

Las automatizaciones que ya creaste a mano no las toca el stack: agregales el precheck vos, con el id que muestra `orca automations list`. Si la automatización corre en otra carpeta que el clon, entrá al clon en el mismo comando, y dale un nombre a cada una que sondee el mismo clon:

```bash
orca automations edit <id> --precheck "cd <clon> && orca-stack novedades <nombre>"
```

#### `sesiones`

```bash
orca-stack sesiones --desde 2026-10-13 --limite 5
```

Solo lectura. Lista sesiones recientes de Claude Code, Pi y agy (agy necesita Node 22.13 o más nuevo) con herramienta, carpeta, inicio y fin, llamadas, tus mensajes, llamadas con error y resultados de más de 15k caracteres. Por defecto, los últimos 2 días y 10 sesiones. Es la entrada de `/retro`.

### 4.2 El ciclo de una tanda

Resumen del "Ciclo de `main`" (en `~/orca/stack/MAIN.md`), con el comando de cada paso:

| # | Paso | Comando o regla |
| --- | --- | --- |
| 1 | Idea nueva o ambigua | Straight shot o `grill-with-docs`, `to-spec`, `to-tickets` (las skills las dispara el humano; `main` propone cuál y espera) |
| 2 | Cada ticket con criterios y `## Reglas` | Reglas numeradas con ejemplos, bordes y errores; cada valor esperado va como `cliente` o `inferido` |
| 3 | Elegir la frontera | Issues abiertos, sin bloqueantes, sin assignee, sin `needs-info`, sin sub-issues. Leer con `gh issue view <n> --json title,body,comments` |
| 4 | Despachar la tanda | `orca-stack despachar <n> <agente>`, un ticket por comando |
| 5 | Vigilar con un solo Monitor | `orca-stack vigilar <n...>`, y `orca-stack estado` en cada evento y al empezar cada turno; atiende `consulta` con `orca orchestration reply` por id o un gate para el humano, `worker-detenido` / `worker-trabado`, y `pr-en-conflicto` con `orca-stack rebote <pr>` cuando el worker se detuvo. Matá el Monitor anterior antes de rearmarlo |
| 6 | Review de cada PR nuevo | `orca-stack revisar <pr> <agente>`; segundo review de pi si toca `riesgo` |
| 7 | Mergear si se cumple la condición | Ver [4.8](#48-review-rebote-y-merge); `orca-stack estado <n>` y, con `ok`, `gh pr merge <n> --merge --match-head-commit <head>`; antes de cada `gh pr merge`, `orca-stack vigilar --merge-de-main <n>` |
| 8 | Rebote | `orca-stack rebote <pr>`; una sola vez por review; `--continuar` si el autor se cortó antes de pushear; `--rdd <lentes>` para el review RDD de un PR de pi |
| 9 | Después del merge | Cerrar a mano el issue si la base no es la rama por defecto; integrar propuestas de `GLOSSARY.md` y ADR; desplegar solo si `despliegue` lo dice, y correr `despliegue.pruebaFuncional`; `orca-stack limpiar` |
| 10 | Cerrar la tanda | Proponer `retro` y, si ya cerró una antes, `handoff` a una sesión nueva |

**Dos caminos de planificación.** Un cambio chico según el test de ODD que no deja abierta ninguna decisión de producto es un **Straight shot**: se sabe qué y dónde cambiar, no toca `riesgo` ni una puerta de una vía y se podría retomar con el pedido y el `git diff`. `main` escribe el ticket sin grill, con `## Reglas` y sus ejemplos (al menos uno negativo), y el humano los confirma en un mensaje antes del despacho; por ejemplo, renombrar un flag de la CLI. Todo lo demás arranca con `grill-with-docs` (que deja `GLOSSARY.md` y ADRs) y sigue con `to-spec` y `to-tickets`, aunque el diff sea de pocas líneas: la cantidad de líneas nunca decide el camino. `wayfinder` llega solo cuando una sesión de `grill-with-docs` se va de las manos, y lo dispara el humano.

### 4.3 Los mods de Claude Code

Son plugins de Claude Code que `global` deja en `~/.claude/mods/` y activa con `CLAUDE_CODE_PLUGIN_DIRS`. Se cargan **al iniciar la sesión**: después de actualizar, abrí una sesión nueva. Se los puede apagar de a uno con `claude plugin disable <mod>@inline --scope user|local|project`. El nombre de cada plugin es el de su carpeta (`name` en `mods/<mod>/.claude-plugin/plugin.json`), y el README documenta el patrón para `marchas`. Si dudás, `claude plugin list` muestra los nombres de tu instalación.

| Mod | Comando | Cuándo actúa | Cómo se apaga |
| --- | --- | --- | --- |
| `tablero-despacho` | `/tablero` | Abre un tablero de PRs, checks, reviews y worktrees (usa `gh`). Los atajos de despacho aparecen solo si hay `despacho` en la config | Deshabilitar el plugin |
| `guardia-despacho` | — | En cada llamada a Bash o PowerShell: niega `gh pr merge` si el worker de ese PR sigue activo; corrige o rechaza scripts de despacho/revisión según reglas; rechaza `orca worktree rm` y `git worktree remove` si la rama del worktree tiene commits que no están en ningún remoto; pregunta el perfil de pi (diálogo "Perfil Pi") cuando falta `--perfil-pi` | El bloqueo de merge, las reglas de protección de worktrees y perfil de pi están siempre activos; las reglas de `despacho` están apagadas salvo que haya `despacho` |
| `bandeja-mensajes` | `/mensajes` | Captura los bloques ` ```mensaje <destinatario> ` que redacta Claude y deja copiarlos o guardarlos | `mensajes.destinatarios` limita los nombres; deshabilitar el plugin |
| `grilling-ok` | — | Responde con un clic (o con `ok`) las preguntas Q1…Qn de un grilling | Deshabilitar el plugin |
| `modo-autonomo` | `/autonomo [meta \| off]` | Instrucción permanente de trabajar hasta la meta (por defecto `producción`) con recordatorio anti-parada acotado (máximo 3). Se apaga solo cuando el agente escribe `[AUTONOMO-LISTO]` | `/autonomo off` |
| `main-md` | — | Solo en el checkout principal (git-dir igual a git-common-dir, en cualquier rama) de un repo con `.orca-stack.json`: al arrancar, al retomar y después de compactar inyecta los pasos de `### Ciclo de main` de `MAIN.md` (`~/orca/stack/MAIN.md`, o el que está junto a `$ORCA_STACK_POLICY_PATH`), precedidos de una línea que dice que salen del mismo archivo al que apunta el contrato. Claude Code corta cada texto de un hook en 10.000 caracteres, así que los pasos van en partes por debajo de ese límite y el resto del archivo se lee desde el puntero. Si no lo puede leer, o no tiene esa sección, deja solo una línea con la ruta | `claude plugin disable main-md@inline --scope user` (o `local`, o `project`) |
| `marchas` | `/marcha [lazy\|medium\|proactive]` | Solo con el perk `marchas` encendido, en el checkout principal de un repo con `.orca-stack.json` o `.orca-stack.local.json` cuyo contrato incluye `Marchas`. Muestra o cambia la marcha | `claude plugin disable marchas@inline --scope user` (o `local`, o `project`) |
| `reloj-cache` | `/compactar-ya` | Muestra cuánto falta para que venza el caché del prompt (supone 1 hora), avisa 10 minutos antes y ofrece compactar | Deshabilitar el plugin |

`marchas` además ajusta el esfuerzo de cada solicitud de `main` (ver [4.6](#46-perks-y-marchas)).

### 4.4 Las skills que instala

`global` las deja en `~/.claude/skills/` y `~/.agents/skills/`.

| Skill | Para qué |
| --- | --- |
| `orca-stack-policy` | Aplica la política local: autoridad, contrato de worker y rol de Engram |
| `orca-setup` | La sesión de `main` entrevista al humano en una ronda para completar `.orca-stack.json` (`"setup": "completo"`). La ofrece sola cuando falta |
| `arena` | N candidatas en paralelo a la misma tarea, elegir una base e injertar lo mejor de las otras |
| `swarm` | Fan-out de N workers de solo lectura, que se resuelve en un informe |
| `sharpen`, `reframe` | Las dispara solo el humano (`/sharpen`, `/reframe`); `main` puede proponerlas en el paso 1 para una idea vaga y espera. `sharpen` hace una tarea más profunda, no más grande, y reescribe el pedido; `reframe` enseña las palabras de experto para lo que se construye y reescribe la descripción con ellas |
| `no-comments` | Autochequeo del autor antes del PR (el brief del ticket lo pide; no cuenta como review): corre `orca-stack lint` y un revisor de contexto limpio que clasifica cada comentario con los cuatro tipos de `CODING_STANDARDS.md` (Tautology, Excuse, Stale, Decision Record) y aplica la acción de cada tipo |
| `principle-attack-the-premise` | Cuando dos arreglos con la misma premisa fallaron en el mismo gate: cuestionar la premisa antes de escribir otro arreglo |
| `principle-explain-the-number` | Antes de confiar o actuar sobre un número medido: encontrar qué lo limita y descartar que mida otra cosa |
| `principle-make-operations-idempotent` | Al diseñar comandos o loops que corren entre caídas y reintentos: converger al mismo estado final |
| `create-formal-verification-skill`, `maintain-formal-verification-skill` | Opcionales, se invocan a mano: generan en el proyecto una skill local de verificación formal (máquinas de estado, carreras e invariantes) y la vuelven a alinear con el código después de cambios; para leer los resultados de TLA+ usan `/statechart` (ver la fila siguiente) |
| `statechart` | Opcional, se invoca a mano (`/statechart`): verifica un modelo TLA+ con TLC y lo dibuja como statechart de Mermaid, con el camino más corto a cada estado que rompe una regla. Necesita Node 22.18 a 22.x, Node 23.6 o posterior, Bun 1.1.5 o posterior, o Deno 2.0 o posterior (lo exige `scripts/statechart`), `mise` y red en la primera corrida; en Windows, WSL o un contenedor |

No instala las skills de Matt Pocock ni Caveman: ver el [README](../README.md#qué-no-instala-y-por-qué). `grill-with-docs`, `sharpen`, `reframe`, `to-spec`, `to-tickets`, `wayfinder`, `triage`, `retro` y `ask-matt` solo las puede disparar el humano; en Claude se escriben `/mattpocock-skills:<skill>`, salvo `grill-with-docs` y `grill-me`, que son de orca-stack (las instala `global`) y se escriben `/grill-with-docs` y `/grill-me`.

### 4.5 Configuración en tres capas

Cada capa pisa a la anterior: los objetos se fusionan clave por clave y **una lista reemplaza a la anterior entera**. Excepción: las reglas `guardia.bloquear` de las tres capas se suman; una capa no puede borrar el bloqueo de otra.

| # | Archivo | Se commitea | Para qué |
| --- | --- | --- | --- |
| 1 | `~/.orca-stack/config.json` | No | Personal, por máquina: `humano`, `agentes.modelos`, `agentes.pi.claudeConfigDir`, `agentes.pi.perfil`, `gentle.orchestrator` |
| 2 | `<repo>/.orca-stack.json` | Sí | Reglas del proyecto |
| 3 | `<repo>/.orca-stack.local.json` | No (`init` lo agrega a `.gitignore`) | Locales o sensibles: destinatarios, bloqueos de agentes |

`<repo>` es el checkout principal (se resuelve con `git rev-parse --git-common-dir`), así que una sesión dentro de un worktree lee los archivos del checkout principal.

Perks: `perks` (`{ "marchas": true }`, `caveman`; ver [4.6](#46-perks-y-marchas)). Claves del contrato: `setup`, `modo`, `ramaBase`, `agentes` (`usa`, `preguntarAntes`, `pi.review`, `<agente>.rddConsentimiento`), `verificacion` (`suite`, `typecheck`, `cuerpoPR`), `riesgo`, `reviewParaMerge` (con `false`, `estado` no exige review para mergear; se lee de la rama base en GitHub), `migraciones`, `review`, `merge`, `despliegue`, `idioma`. `agentes.<agente>.rddConsentimiento` es `"politica"` (por defecto) o `"humano"`: con `"politica"`, `despachar`, `rebote` y `reanudar` escriben `orca-stack/rdd-consentimiento.json` en el git dir propio del worktree (`{"version":1,"granted":[]}`, y con `rebote --rdd` el head del PR en `granted`), y el Gentle Shell de pi contesta solo: `declined` sobre el candidato propio del worker y `granted` sobre el pedido `RDD:` de `main` para ese head; los briefs les dan la misma respuesta a codex y agy. Con `"humano"` no se escribe el archivo. `migraciones`, `{ "glob": "<dir>/*.sql", "numero": "^(\\d+)_" }`, hace que `orca-stack estado` exija que cada migración nueva de un PR tenga un número mayor que la más alta de la rama base. `cuerpoPR` permite configurar un comando con placeholder `{file}` para pre-validar localmente el cuerpo del PR antes de crearlo; la validación de `## Evidencia` acepta títulos exactos declarados en `test()`/`it()`, describe paths aceptados por su último segmento y patrones de template, exigiendo que solo los nombres de test lleven backticks y las verificaciones sin test vayan en texto plano. Claves de los mods: `humano`, `mensajes.destinatarios`, `despacho.script`, `despacho.revisar`, `guardia.bloquear`, `guardia.modeloClaude`. La tabla completa está en el [README](../README.md#claves) y en la [guía de setup](guia-setup.md#parte-4-configuración-de-los-mods-dónde-va-cada-cosa).

Ejemplo: bloquear a un agente sin cuota hasta una fecha, en `.orca-stack.local.json`:

```json
{
  "guardia": {
    "bloquear": [
      { "agente": "codex", "hasta": "2026-10-29", "motivo": "Codex sin cuota: despachá a claude o agy." }
    ]
  }
}
```

La fecha `hasta` es local: `AAAA-MM-DD` se levanta a las 00:00 de ese día, y `AAAA-MM-DDTHH:MM` (por ejemplo `"2026-11-19T19:12"`, sin zona) a esa hora. Otro formato, como `"2026-11-19 19:12"` o `"19:12"`, se rechaza con un error que nombra los dos válidos. Mientras no llegue, `despachar`, `revisar` y `rebote` rechazan ese agente con el `motivo`.

#### Reviews de codex con ChatGPT Web, sin cuota de Codex

[codex-chatgpt-web](https://github.com/miuuyy/codex-chatgpt-web) suma los modelos de ChatGPT Web al selector de Codex, con slugs `chatgpt-web/<modelo>`, y los cobra contra los límites de ChatGPT en vez de la cuota de Codex. orca-stack no necesita nada especial: `agentes.modelos` ya separa el modelo con el que codex implementa del modelo con el que revisa. En `~/.orca-stack/config.json`:

```json
{
  "agentes": {
    "modelos": {
      "codex": {
        "implementar": { "modelo": "gpt-6-luna", "esfuerzo": "high" },
        "revisar": { "modelo": "chatgpt-web/gpt-6-sol", "esfuerzo": "high" }
      }
    }
  }
}
```

Con eso, `orca-stack revisar <pr> codex` lanza `--model chatgpt-web/gpt-6-sol -c model_reasoning_effort="high"`, y `despachar` sigue usando `gpt-6-luna`.

Todavía no se probó de punta a punta con orca-stack. El primer `orca-stack revisar <pr> codex` real que publique un review con `Revisor:` y `Commit:` es la prueba; hasta entonces, tomá esta sección como configuración esperada, no como algo verificado.

Antes, una vez y a mano, siguiendo el [Get started del launcher](https://github.com/miuuyy/codex-chatgpt-web#get-started):

1. Instalá el launcher.
2. Iniciá sesión en ChatGPT.
3. Instalá los modelos y reiniciá Codex.
4. Completá el [Full harness](https://github.com/miuuyy/codex-chatgpt-web#full-harness) (MCP) del launcher. El revisor lee archivos y corre la suite; sin el harness, el modelo responde sin herramientas locales.

Bordes:

- La familia sale del último tramo del slug: `chatgpt-web/gpt-6-sol` es `gpt`. Codex no puede revisar un PR de codex si ambos usan modelos de la familia GPT.
- Según su arquitectura, el launcher enruta por su daemon local (`openai_base_url`) todas las llamadas de Codex, también las de los modelos nativos. Si el daemon no corre, fallan también los workers de codex.
- El daemon guarda tu sesión de ChatGPT y le manda el código del repo a ChatGPT Web. Automatizar la web de ChatGPT probablemente va contra los términos de uso de OpenAI (inferido). Pensalo dos veces antes de usarlo con código de un cliente.
- Es automatización no oficial de la web de ChatGPT. Si la web cambia, falla de forma explícita; nunca cambia de modelo por su cuenta. Un pedido de aprobación inesperado del lado de ChatGPT falla cerrado, y un revisor desatendido no puede contestarlo.

### 4.6 Perks y marchas

Un perk es una parte opcional del stack que se enciende en la config, en cualquiera de las tres capas (ver [4.5](#45-configuración-en-tres-capas)). Los perks están **apagados por defecto**: sin la clave `perks`, sin el perk o con un valor que no es `true`, cuenta como apagado, y orca-stack funciona completo sin ninguno. `doctor` avisa de un valor que no es booleano. Para encender las marchas, por ejemplo en `.orca-stack.json`:

```json
{ "perks": { "marchas": true } }
```

y volvé a correr `orca-stack init`: el contrato suma la sección `Marchas`, que apunta a `~/orca/stack/MARCHAS.md` (el fragmento del perk, que `global` instala siempre junto a `MAIN.md`), y las marcas `Marcha:` y `Esperando marcha:`. `MAIN.md`, `ORCA-STACK.md` y `ROLE-BRIEFS.md` no traen reglas de marchas en ningún caso. Sin marchas, `main` colabora con los workers según las reglas del Despacho y el modo autónomo trata `Esperando marcha:` como cualquier otro cierre. Caveman es un perk opcional, apagado por defecto:

- `{ "perks": { "caveman": true } }`: el contrato suma la viñeta de Caveman con un puntero a `~/orca/stack/CAVEMAN.md` y los wrappers escriben `ORCA_STACK_MODE=auto` y `ORCA_STACK_CAVEMAN_LEVEL=caveman`, que disparan la skill. Apagado, escriben `off` en las dos.

El contrato sigue la config fusionada; los marcadores de los wrappers siguen solo `~/.orca-stack/config.json`, así que después de cambiar ahí un perk volvé a correr `orca-stack global`. Por eso, prender `perks.caveman` solo en `.orca-stack.json` pone la viñeta en el contrato de ese repo, pero el disparador automático de Caveman sigue la capa personal. `doctor` acepta `off` (o la variable vacía) mientras el perk está apagado y exige los valores de arriba cuando está encendido.

Lo que sigue vale solo con el perk `marchas` encendido.

La marcha fija cuánto explora, delega, consulta y narra `main`. Solo toca la lista cerrada de perillas K1 a K11 de `MARCHAS.md`; está por debajo de las instrucciones del proyecto, los ADRs, la spec y el ticket.

| Marcha | Cuándo | Esfuerzo de `main` (mod `marchas`) |
| --- | --- | --- |
| **Lazy** | Solo queda trabajo ya especificado | Máximo `medium`. Un item que deja de estar especificado espera un cambio de marcha |
| **Medium** | Por defecto; cada sesión nueva empieza acá | No lo reescribe |
| **Proactive** | Planificación (`grill-with-docs`, `to-spec`, `to-tickets`) o una tanda que toca `riesgo` | Mínimo `xhigh`; `main` vigila los items en curso y contesta consultas |

- **Solo el humano cambia la marcha**, con `/marcha <lazy|medium|proactive>`. `main` nunca ejecuta `/marcha`: sugiere el cambio en una línea (por ejemplo `Sugiero subir a Proactive para #42 (toca riesgo): /marcha proactive`), como mucho una vez por item y señal.
- Sin un mensaje `Marcha:`, rige Medium. Al cerrar una tanda se propone volver a Medium.
- Un `/effort` manual gana hasta el siguiente cambio de marcha. Elegir en el menú de `/effort` el mismo nivel que ya estaba **no** cuenta como ajuste manual, porque el mod no lo distingue de cerrar el menú. Más detalle en `mods/marchas/README.md`.
- En modo autónomo, si solo quedan items esperando un cambio de marcha, `main` cierra sin escribir `[AUTONOMO-LISTO]` y deja `Esperando marcha: <items>`.
- El estado de marcha de una sesión caduca a los 30 días desde el último `/marcha <marcha>`; una sesión retomada con la clave vencida empieza en Medium.

### 4.7 Modos `multiagente` y `un-agente`

| | `multiagente` | `un-agente` |
| --- | --- | --- |
| Quién implementa | Workers despachados por `main` | La misma sesión, con ODD |
| `despachar`, `rebote` | Funcionan | Se niegan: "no hay workers" |
| Review de registro | Otro agente, con `revisar` | Un subagente de contexto limpio (idealmente de otra familia de modelos) o el humano, según `review` |
| Comando clave | `despachar`, `revisar`, `vigilar` | `brief-revision` |

En `un-agente`, `main` ejecuta `brief-revision <pr> --modelo <modelo>`, le da al subagente la ruta del brief, el subagente escribe el review en el archivo que el comando imprime, y `main` lo publica con `gh pr review <n> --comment --body-file <file>` y remueve el worktree detached con `git worktree remove <path>`. Si `review` es `"humano"`, `main` solo registra su veredicto (`Revisor: humano`, `Commit: <sha>`). **Sin un review de otro contexto no se mergea.**

En `un-agente` con revisión por subagente, `estado` reconoce `Revisor: subagente (<modelo>)` y `Commit: <sha>` en PRs de `agy`, `codex` y `pi`. La revisión la hace un contexto distinto del autor, de otra familia si hay una disponible. En rutas de `riesgo` alcanza ese único review independiente si nombra el SHA completo del head actual, cubre las rutas de riesgo y no hay bloqueos vigentes. No reemplaza la revisión humana, la de `multiagente` ni el RDD explícito de Pi (`agentes.pi.review: "rdd"`).

### 4.8 Review, rebote y merge

**Quién revisa.** `claude` ya no es un agente worker (ADR 0006): el roster activo es `agentes.usa` menos `claude` y menos los agentes con una regla `guardia.bloquear` vigente (puede ser solo `pi`; si `agentes.usa` todavía incluye `claude`, `doctor` avisa y `estado` no lo propone). Un revisor nunca corre un modelo de la misma familia que el autor. En un PR de `agy` o `codex`, revisa otro agente disponible del roster (por ejemplo, en roster `pi, agy`, el review de registro de un PR de `agy` es de `pi`, nunca de `agy`), y `pi` sigue haciendo de segundo review en los PRs de otros agentes que tocan `riesgo`. En un PR de `pi`, alcanza con un review cruzado limpio de un agente del roster de otra familia (si hay varios candidatos, `falta` propone primero uno que no esté en `preguntarAntes`); si el roster no tiene ninguno, `falta` pide `orca-stack rebote <pr> --rdd <lentes>` (`risk` en rutas de `riesgo`) y nunca bloquea por falta de agentes.

**Formato del review** (marcas fijas, no se traducen):

```text
Revisor: <agente>
Commit: <sha>

## BLOQUEA
1. `archivo:línea` (introducido|empeorado, test|comando|regla escrita|regla sin test, implementación|interpretación): el problema. Su evidencia. El arreglo, en una línea.

## SUGERENCIAS
(como mucho tres, una línea cada una; lo inferido primero)
```

Sin bloqueos, `## BLOQUEA` dice `nada`. Solo bloquea la evidencia concreta: `test` (un test del revisor que falla, con su código), `comando` (un comando y su salida), `regla escrita` (un `archivo:línea` que rompe una regla citada de `CODING_STANDARDS.md` o `AGENTS.md`) o `regla sin test` (la regla o criterio del ticket, nombrado, que el diff no cumple o no prueba). Solo cuentan el `AGENTS.md` y el `CODING_STANDARDS.md` del repo: una regla de las instrucciones globales del revisor, como la regla ASCII de `~/.codex/AGENTS.md`, es para el código que escribe ese agente y no bloquea un PR ajeno. Lo inferido va a `## SUGERENCIAS` con qué correr para confirmarlo: "puede haber una race si corren dos `despachar`", sin reproducción, no bloquea. Los bloqueos de **interpretación** van al humano; `main` no los resuelve con `Decidido por main`.

**Condición de merge** (la verifica `main` con `gh pr view <n> --json title,body,comments,reviews` y `gh pr checks <n>`):

1. Hay un review sin bloqueos con evidencia concreta (un bloqueo inferido cuenta como sugerencia) y un `Revisor:` distinto del `Implementador:`; o, tras un rebote mecánico, un comentario de `main` con `Verificado por main: hallazgos <n,…> corregidos en <sha>`; o `Decidido por main: <hallazgo> — <razón>` por cada hallazgo que siga en pie tras la segunda ronda.
2. Esos comentarios llevan `Commit: <sha>` igual al `headRefOid`: un review limpio de un commit anterior no cuenta.
3. CI en verde (o, sin CI, la suite completa en verde dicha por el revisor).
4. Si hubo segundo review de pi, también está limpio.
5. `merge` dice que `main` mergea sola; si no, le pide el merge al humano.

En un PR que toca `riesgo`, los reviews son siempre sobre el `headRefOid`, y un bloqueo sobre ese commit no se salda con `Decidido por main`.

> **Regla de este repo** (`AGENTS.md` del propio orca-stack): hoy no se despachan reviews; `main` mergea con la CI verde y el `## Evidencia` en el cuerpo del PR. Esto es una excepción del repo, no del stack.

**Rebote.** Un PR rebota una vez por review. Un bloqueo sin evidencia concreta cuenta como sugerencia: no rebota el PR ni frena el merge. Para CI roja, `rebote` se niega mientras haya checks pendientes (corrélo de nuevo cuando termine la CI). Los checks se comparan dentro de la corrida más nueva de cada workflow: las filas de una corrida anterior no cancelan ni justifican un rebote; si un check falta en la corrida más nueva, se considera pendiente. Ante un check `CANCELLED`, `rebote` consulta si ya hay una corrida más nueva de ese workflow: si existe, se niega como pendiente y espera; si no, muestra `gh run rerun <run> --failed` para que `main` la re-ejecute. Si la falla es de infraestructura, `main` re-ejecuta el job y no rebota al autor. Después del segundo rebote de CI, si vuelve a fallar, `main` escribe un `Diagnóstico: main` sobre el head con una hipótesis nueva y rebota de nuevo, hasta cuatro rebotes de CI; sin una hipótesis nueva o con el tope alcanzado, agrega `needs-info` al issue e informa al humano. La CI roja nunca se salda con `Decidido por main`. Después de un rebote por conflicto, el merge del autor es un push a mano (paso 7 (b)): main mergea con un review nuevo sobre el head nuevo o, fuera de `riesgo`, con `Verificado por main` escrito tras leer el diff de la resolución.

**Cuerpo del PR.** Sigue la skill `pr`: `## Summary`, `## Evidencia` y `## Merge Danger`. Un PR de ticket lleva `Closes #<n>`, `Implementador: <agente>` y una fila de `## Evidencia` por cada regla y por cada entrada pública tocada, con el nombre exacto del test y la línea de la corrida en verde. Un PR de orquestación no lleva `Closes #`.

### 4.9 Arena y swarm

| | Arena | Swarm |
| --- | --- | --- |
| Para qué | Elegir entre N candidaturas a un diseño o arreglo, cuando se conoce la causa | Diagnosticar o explorar con N lectores en paralelo |
| Escribe código | Sí, cada candidata en su worktree aislado (`worktree-agent-<id>`) | No: solo lectura, no publica nada |
| Autorización | Siempre el OK del humano (una línea: por qué, N, en qué se diferencian, rúbrica) | Un swarm chico de solo lectura sobre código, issues y PRs no requiere OK, pero nunca se hace en Lazy. Cualquier otro, sí |
| Resultado | `## Arena` en el artefacto; el veredicto del judge es una recomendación y decide el humano | `## Swarm` en el artefacto; no reemplaza CI ni `Verificado por main` |

Antes de cualquier fan-out se comprueba que git ignore `.claude/worktrees/` con `git check-ignore`; si no, no se ejecuta. Ultracode (solo lo activa el humano) autoriza la fan-out propia de `main`, pero nunca la nota de un worker y no sobrevive a un handoff. La arena nunca reemplaza el segundo review en una puerta de una vía.

### 4.10 El chequeo de `## Evidencia` en CI

El job `evidencia` de CI (PR #202) lee el cuerpo actual del PR y comprueba que **cada nombre de test citado en `## Evidencia` exista** en `test/*.test.mjs` o en `mods/*/tests/`; `ci-ok` lo exige. Un PR que cierra un issue necesita además una tabla con columna `Test` y al menos una fila. Se vuelve a correr cuando editás el cuerpo del PR (la CI ahora también escucha el evento `edited`).

Cómo se lee la tabla: busca tablas dentro de `## Evidencia` cuya segunda columna empiece con `Test`; en esa columna toma los textos entre backticks, y en la columna de la corrida los títulos de la forma `` `✔ nombre (12ms)` `` (runner de Node) o `` `(pass) nombre [12ms]` `` (runner de Bun). Se ignoran: los comandos (`npm ...`, `node ...`, `gh ...`, `orca-stack ...`, etc.), las rutas o archivos (`src/cli.mjs`), los bloques de código y los comentarios HTML. Salidas:

- Sin una referencia de cierre a un issue: si no hay nombres de test que comprobar, pasa con "Sin ## Evidencia: nada que comprobar". En cambio, si el PR cierra un issue y no hay una tabla `Test` con filas, falla con `Evidencia: el PR cierra #<n> pero no encuentro en ## Evidencia una tabla con columna Test`.
- Todos existen: `Evidencia OK: <n> nombres de test verificados`.
- Falta alguno: sale con 1 y dice `Evidencia fila <n>: no encuentro el test `<nombre>` en test/ ni mods/*/tests/`.

Para probarlo en local, con el cuerpo en un archivo: `node scripts/check-evidencia.mjs <archivo>`.

### 4.11 La verificación formal de `rebote`

`formal/rebote/Rebote.tla` es un modelo TLA+ de los límites de `orca-stack rebote` (paso 8 del contrato), y TLC lo recorre entero. Comprueba cinco promesas: el rebote de review pasa solo sobre un head con un review bloqueante propio (se cuenta por el `Commit:` del review), el de CI como mucho cuatro veces sobre SHAs distintos (`CiBounceAtMostFour`), el tercero y el cuarto de CI solo con un `Diagnóstico: main` sobre ese head, con una `Siguiente hipótesis:` que no esté vacía ni sea `ninguna`, publicado después del último `Rebote CI:` (`CiBounceFromThirdNeedsDiagnosis`, #396), el de conflicto una vez por head, y un hallazgo de interpretación nunca llega al autor. También modela los 3 intentos de `gh pr comment` y la salida con error cuando fallan todos (#310).

Límites y supuestos: un PR, un autor y una sola sesión de `main` (no hay dos `rebote` a la vez); cada corrida de `rebote` es un paso indivisible; 5 heads distintos (`MaxHead=5`, para que un quinto rebote de CI sea alcanzable); cuando el autor pushea, del head que queda atrás el modelo guarda solo lo que se vuelve a leer (sus marcadores y rebotes de CI, su review bloqueante de implementación y un marcador adeudado), porque sin esa abstracción TLC no termina; la CI de cada head se resume como pendiente, verde o roja (no se modelan los checks cancelados ni el contenido del brief); los reviews de interpretación de un head se resumen en si alguno ya tiene una `Respuesta del humano:` posterior y si alguno no la tiene, porque una respuesta salda los reviews anteriores a ella y ninguno posterior; y, cuando `rebote` sale con error, `main` publica el marcador impreso antes de cualquier otro `rebote`.

Cada `.cfg` tiene un resultado esperado: `rebote.cfg` y `rebote-commentfail.cfg` pasan; cada `broken-*.cfg` apaga un resguardo y tiene que fallar con su invariante (por ejemplo, `broken-ci-limit.cfg` deja pasar un quinto rebote de CI y `broken-diagnosis.cfg` deja pasar el tercero sin diagnóstico). `check.sh` compara cada resultado con el esperado y sale con 1 si alguno difiere. Para correrlo en local hacen falta Java 11 o posterior y `tla2tools.jar` 1.7.4:

```bash
TLA2TOOLS=/ruta/a/tla2tools.jar bash formal/rebote/check.sh
TLA2TOOLS=/ruta/a/tla2tools.jar JAVA=/ruta/a/java bash formal/rebote/check.sh   # si java no está en el PATH
```

El job `formal` de CI (en `ubuntu-latest`) baja el jar de la release v1.7.4, comprueba su SHA-256 antes de correr TLC (si no coincide, falla sin correrlo) y ejecuta `check.sh`; `ci-ok` lo exige. Los contraejemplos del modelo se reproducen sobre el código real en `test/formal-rebote-replay.test.mjs`, que corre en `npm run verify` y no necesita Java.

Si un cambio toca `reboteCommand` o el paso 8, seguí la skill `verify-rebote` (`.claude/skills/verify-rebote/SKILL.md`): dice cuándo hay que actualizar el modelo y cómo. Claude la carga sola como skill del proyecto; codex y agy no leen `.claude/skills/`, así que la abren por esa ruta. Para leer un resultado (el camino más corto a una violación, o el diagrama de estados) está la skill `/statechart` de pstack, que no corre en Windows nativo: usala desde WSL, Linux o macOS.

## 5. Casos borde

Tomados del código, los tests y el contrato. Cada fila dice qué pasa y qué hacer.

| Caso | Qué pasa | Qué hacer |
| --- | --- | --- |
| Un agente sin cuota | `despachar`, `revisar` y `rebote` rechazan al agente con una regla `guardia.bloquear` vigente y muestran el `motivo`. Si ya se lanzó y la terminal muestra un mensaje de cuota, el comando falla. El banner de codex que dice cuánto queda (`⚠ 5h limit: 50% left · resets at 00:57`) no cuenta; `0% left` o `You've hit your usage limit`, sí | Agregá la regla `guardia.bloquear` en `.orca-stack.local.json` con la fecha de vuelta y despachá a otro agente |
| Ticket citando una ruta que no existe en `origin/<ramaBase>`, o ignorada por git | `despachar` aborta antes de asignar o crear nada | Citá una ruta versionada o pusheá el archivo |
| El issue ya tiene assignee, incluso si es tu propia cuenta | Está tomado: todas las sesiones usan la misma cuenta | No lo asignes a mano; si es un despacho viejo, revisá `orca worktree ps` |
| Falla algo después de crear el worktree | El mensaje lista lo que quedó (assignee, worktree, brief) y cómo recuperarlo; un reintento lo rechaza el cerrojo | Seguí la lista del mensaje antes de reintentar |
| Llamada rechazada o interrumpida | El despacho pudo haber salido igual | Antes de repetir: `orca worktree ps --json`, `git status`, `gh pr view` |
| La terminal del worker volvió al prompt de PowerShell o muestra cuota | `despachar`/`revisar`/`rebote` fallan tras tres lecturas de pantalla (no detectan prompts de bash ni `cmd.exe`) | Revisá la terminal a mano; el mensaje trae la pantalla |
| Codex pide confiar en la carpeta | Falla con una pista de cómo confiar y sin haber mandado el brief | Seguí la pista (`orca-stack doctor` también la avisa) |
| Un worker que se detuvo sin abrir PR | No hay PR que `vigilar` detecte; el issue queda con assignee y worktree | Mirá el worktree en Orca; no despaches de nuevo (el cerrojo lo rechaza). Releé el brief y decidí con el humano |
| Autor ya salió y hay bloqueos de review | `rebote <pr>` relanza en su worktree y publica `Rebote: <sha>` | Si el worktree no está limpio, o tiene commits que no están en el head del PR, `rebote` se niega; si solo está atrás del head, lo adelanta |
| Hallazgo de `interpretación` (lo dice el último elemento de su etiqueta, no las palabras de su texto) | Solo bloquea el rebote por review: va al humano | Pasale las dos lecturas con sus razones; no uses `Decidido por main`. Publicá su respuesta como `Respuesta del humano:` en el PR o en el issue que cierra: un comentario así posterior al review salda el hallazgo, y `rebote` lo manda al autor con el enlace |
| CI con un check `CANCELLED` | Si ya hay una corrida más nueva, `rebote` se niega como pendiente; si no, lista los reruns | Esperá a la nueva corrida o, si no existe, corré `gh run rerun <run> --failed` |
| CI con checks pendientes | `rebote` se niega | Esperá a que termine |
| Tercer o cuarto rebote de CI sin un `Diagnóstico: main` sobre el head, publicado después del último `Rebote CI:` | `rebote: falta un Diagnóstico de main sobre <sha> para el rebote de CI <k>`; no publica marcador ni lanza nada | Publicá el `Diagnóstico: main` con `Causa:`, `Probado:`, `Siguiente hipótesis:` y `Commit: <headRefOid>`, y repetí |
| `Diagnóstico: main` con la `Siguiente hipótesis:` vacía o `ninguna` | `rebote: el Diagnóstico de main sobre <sha> no trae una Siguiente hipótesis`; no publica marcador ni lanza nada | Si tenés una hipótesis nueva, publicá otro diagnóstico; si no, agregá `needs-info` al issue e informá al humano |
| Quinto rebote de CI | `rebote: tope de 4 rebotes de CI alcanzado en el PR #<n>`; no publica marcador ni lanza nada | Agregá `needs-info` al issue e informá al humano |
| PR en conflicto con la base (`mergeable: CONFLICTING`) | `rebote <pr>` relanza al autor con la sección `## Merge conflict` y publica `Rebote conflicto: <sha>`, aunque no haya bloqueos y la CI esté verde, falte o siga pendiente; un segundo rebote por conflicto sobre el mismo head se niega. Con `UNKNOWN` se niega hasta que GitHub termine de calcular | Repetí si dijo `UNKNOWN`. Al volver, mergeá con un review nuevo sobre el head nuevo o, fuera de `riesgo`, con `Verificado por main` tras leer el diff de la resolución |
| CI roja después del segundo rebote de CI | `main` escribe un `Diagnóstico: main` con una hipótesis nueva y rebota, hasta cuatro rebotes de CI; sin hipótesis nueva o con el tope, `needs-info` e informe al humano. No se salda con `Decidido por main` | Leé `gh run view --job <job> --log-failed`; si es infra, re-ejecutá |
| PR atrás de `ramaBase` (BEHIND) con la rama protegida | `gh pr merge` se niega | `gh pr update-branch <n>`, esperá la CI del head nuevo, mergeá. El review anterior sigue valiendo solo si el head nuevo es un merge de GitHub (`web-flow`, firma verificada, primer padre el commit revisado). Un merge pusheado a mano no cuenta. En `riesgo`, los reviews se piden de nuevo |
| Dos sesiones de `main` en el mismo repo | Se pisan: el assignee es un cerrojo que ambas ven igual | Una sola sesión de `main` por repo |
| Monitor rearmado | Si el anterior sigue vivo, le roba los eventos al nuevo | Matá el anterior antes de rearmar. Con `vigilar`, rearmar con los mismos argumentos retoma sin repetir eventos |
| `main` mergea y el Monitor devuelve su propio merge | Un merge de `main` se ve igual que uno del humano | Correr `vigilar --merge-de-main <n>` antes de cada `gh pr merge` y de nuevo tras `update-branch`; vale 30 minutos |
| `vigilar` no puede leer GitHub | Emite `vigilar-ciego: <error>` tras tres vueltas fallidas, una vez por corte | Revisá `gh auth status` y la red; sigue vigilando solo. Un issue ilegible o un cursor que no se puede escribir no lo detienen |
| Cuerpo de PR o review con acentos desde la consola de Windows | La consola rompe los acentos si el texto viaja por tubería | Mandalo siempre con `--body-file`, nunca por tubería |
| Codex en Windows escribe cada letra acentuada como dos caracteres raros | PowerShell 5.1 lee UTF-8 sin BOM como cp1252 | `global` agrega la regla ASCII a `~/.codex/AGENTS.md`; sumá a mano la línea de `$PROFILE` (ver la [guía de setup](guia-setup.md#codex-en-windows-acentos-rotos)) |
| `gentle-ai sync` reescribió el bloque de `~/.claude/CLAUDE.md` | El bloque vuelve completo y `doctor` lo avisa | Volvé a correr `orca-stack global` |
| `orca worktree rm` o `git worktree remove` sobre una rama con commits sin pushear | `guardia-despacho` lo rechaza (y si no puede resolver la rama, también) | Pusheá la rama, o confirmá con `git branch --no-merged origin/<ramaBase>` que no se pierde nada |
| Una arena dejó ramas `worktree-agent-<id>` | El owner puede borrar las suyas de a una, sin `--force`, si no tienen upstream y la nota de síntesis ya está publicada | `git worktree remove` y después `git branch -D`; nunca por patrón ni con `orca worktree rm` |
| Tu checkout local de gentle-pi no tiene su binario Gentle AI (un clon o un `git pull` no corren su `postinstall`) | `doctor` falla; `despachar`, `rebote` y `reanudar` a pi se niegan antes de lanzar, con el mismo mensaje | Corré el comando que imprimen (`cd <checkout> && node scripts/install-gentle-ai.mjs`), o `npm install` en el checkout |
| El setup quedó pendiente | `despachar`, `revisar` y `rebote` se niegan | Abrí una sesión de Claude en el checkout principal: `orca-setup` lo ofrece |
| Estás dentro de un worktree y corrés `despachar` | "Esto es un worktree" | Corrélo desde el checkout principal |
| `/effort` cambia el esfuerzo con una marcha activa | Cuenta como ajuste manual solo si abriste el menú o corriste `/effort auto` después del último `/marcha` | Ver `mods/marchas/README.md` |
| Rewind a antes de un cambio de marcha | La etiqueta de marcha puede mostrar la marcha nueva aunque el mensaje de postura se haya ido (issue #163) | Repetí `/marcha <marcha>` |
| Una `ruta de riesgo` sin review limpio | `orca-stack estado` lista el bloqueo en `falta` y dice qué agente despachar | Despachá el review que falta con `orca-stack revisar <pr> <agente>` |

## 6. Manejo: operación y problemas

### Día a día

```bash
orca-stack doctor                    # verificación diaria, desde la raíz del proyecto
orca-stack despachar 12 agy          # ticket -> worker
orca-stack vigilar 12 13 14          # Monitor de la tanda
orca-stack revisar 15 pi             # review del PR #15
orca-stack rebote 15                 # relanzar al autor
orca-stack sesiones                  # para /retro
```

`/tablero` en Claude Code muestra PRs, checks, reviews y worktrees de un vistazo; `/marcha` muestra la marcha actual, que también se ve a la derecha del pie del prompt.

### Cómo leer `doctor`

`✖` es una falla (código 1), `⚠` un aviso (código 0) con el comando que lo arregla. Revisa: autodiagnóstico de cada wrapper (`--orca-stack-self-test`), versiones de Pi (`1.2.0` o más nueva; probado con `1.5.2`) y paquetes (gentle-pi `4.8.0`, pi-claude-bridge `0.12.0`, gentle-engram `0.7.0`); un paquete que Pi carga desde una carpeta local en `~/.pi/agent/settings.json` cuenta como instalado y solo avisa si su versión es anterior; si es gentle-pi, falla cuando falta su binario Gentle AI package-local (le pregunta la ruta a su `runtime/gentle-ai-binary.mjs`, avisa si no puede, e imprime `cd <checkout> && node scripts/install-gentle-ai.mjs`), el comando `gentle-shell` (vale el autocontenido de `gentle-shell upgrade` en `4.8.0` o más nuevo aunque no esté en el PATH; avisa si es anterior o si un `gentle-pi` global de npm lo puede tapar), login de Pi (se omite con `--offline`), mods en `CLAUDE_CODE_PLUGIN_DIRS`; avisa si está activo el plugin `caveman` de Claude Code (sus hooks duplican el control de Orca); scripts de `despacho` que no existen, deriva (plugin de Matt por debajo de 1.3.1, skills duplicadas, una skill de grill (`grill-me`, `grill-with-docs` o la base que cargan) que no es la de orca-stack, bloque viejo de `CLAUDE.md`, bloque de gentle-ai reescrito), `engram` anterior a 3.4.0, y en Windows con `codex` en uso, la lectura de acentos. También avisa si falta `"setup": "completo"`. **Corrélo desde la raíz del proyecto**: algunas comprobaciones dependen de la config de ese repo.

### Dónde vive el estado

| Qué | Dónde |
| --- | --- |
| Registro de lo instalado (lo usa `remove`) | `~/.orca-stack/state.json` |
| Configuración personal | `~/.orca-stack/config.json` |
| Respaldos | `~/.orca-stack/backups/<fecha>/` (nunca al lado del archivo) |
| Copia del CLI y de `gentle` | `~/.orca-stack/cli/`, `~/.orca-stack/gentle/orchestrator.md` |
| Política y wrappers | `~/orca/stack/` (`ORCA-STACK.md`, `ROLE-BRIEFS.md`, `MAIN.md`, `scripts/`) |
| Briefs de despacho y review | `~/orca/briefs/` |
| Mods | `~/.claude/mods/` y `env.CLAUDE_CODE_PLUGIN_DIRS` en `~/.claude/settings.json` |
| Skills | `~/.claude/skills/` y `~/.agents/skills/` |
| Cursor de `vigilar` | `<git-common-dir>/orca-stack/vigilar.json` |
| Merges registrados por `main` | `<git-common-dir>/orca-stack/vigilar-merges.json` |
| Última corrida de cada precheck `novedades` | `<git-common-dir>/orca-stack/novedades.json` |
| Perfil de pi fijado por worktree | `.pi/gentle-ai/profile.json` (fuera de git, vía `info/exclude`) y `<git-common-dir>/gentle-ai/profile-pin.json` (el del clon gana) |

Para no tocar tu carpeta personal al probar: `ORCA_STACK_HOME=/ruta/temporal orca-stack global`.

### Problemas frecuentes

| Síntoma | Arreglo |
| --- | --- |
| Los mods no aparecen | Reiniciá Claude Code y corré `doctor` |
| Un mod viejo y uno nuevo cargan a la vez | Dejá solo las carpetas de `~/.claude/mods/` en `CLAUDE_CODE_PLUGIN_DIRS` |
| Gentle Shell no responde | `pi` y después `/login` |
| `pi install` de gentle-pi falla en Windows | Instalá Go 1.25.10 o más nuevo y ponelo en el `PATH` |
| `Hay más de un bloque orca-stack:begin` | Dejá uno solo y repetí el comando |
| La guardia no bloquea nada | No hay `despacho` en ninguna capa, o la fecha `hasta` ya pasó |
| Un agente no puede correr una skill de Matt | Esas skills solo se activan cuando una persona escribe el comando |

La tabla completa está en la [guía de setup](guia-setup.md#parte-6-problemas-comunes).

### Actualizar y desinstalar

- **Actualizar:** volvé a correr `global` con la versión nueva (`npx github:Gagaismo/orca-stack#<tag> global`). Es idempotente. Gentle Shell se actualiza así también. Tras `gentle-ai sync`, volvé a correr `global`. Abrí una sesión nueva de Claude Code para que carguen los mods.
- **Desinstalar:** `orca-stack remove` (y `--with-pi` si querés sacar lo de Pi). Conserva los respaldos y tu `config.json` editado.
- **Probar sin riesgo:** `--dry-run` en cualquier comando que escribe.

## 7. Qué hay solo en `main`

Marca usada en todo el manual: **`[solo en main]`** = mergeado después del tag `v0.29.0`, todavía no publicado en un release.

(nada por ahora)

Cuando salga el próximo release, esta sección se vacía y las marcas se sacan.
