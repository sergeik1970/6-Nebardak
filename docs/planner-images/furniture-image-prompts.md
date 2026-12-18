# Картинки мебели для планировщика: требования и промпты

Планировщик Стильфани показывает мебель на плане комнаты картинками «вид сверху».
Сейчас это набор A: файлы `next/public/images/furniture-20261031/*.webp`, их размеры
описаны в `next/src/shared/lib/furniture-planner/furniture-plan-images.json`. Те же картинки
идут в миниатюры каталога. В PDF-чертеже мебель по новому требованию рисуется линиями,
так что картинки нужны для экрана, а не для печати.

У части предметов картинок нет, и планировщик рисует вместо них линейный символ. У некоторых
стандартных размеров своей картинки нет, поэтому берётся картинка соседнего размера и
растягивается. Ниже перечислено, что нужно сгенерировать, и даны готовые промпты. Если
какие-то картинки придут позже, ничего не сломается: пока их нет, остаётся символ.

Промпты написаны по-английски, потому что генераторы лучше понимают английский. Пояснения
к ним даны по-русски.

## Как выглядит набор A (это нужно повторить)

- **Камера.** Строго сверху, ортографическая проекция, без перспективы. Боковые грани не
  видны; объём читается только по мягкой светотени на подушках, сиденьях и складках ткани.
- **Свет.** Мягкий, рассеянный, чуть тёплый, без направленных теней. Тень едва заметна и
  лежит только у края предмета: в готовых файлах полупрозрачных пикселей около 1 %.
- **Фон.** Прозрачный, картинка обрезана по предмету.
- **Материалы.**
  - Дерево светлое, розоватое (дуб или клён), с тонкой прямой текстурой вдоль длинной стороны.
  - Ткань пудрово-бежевая и персиковая, рогожка или букле с видимым плетением.
  - Акценты: абрикосовые и оранжевые подушки, тонкий терракотовый кант на диванах, маленькие
    терракотовые ручки, которые выступают за передний край тумб и комодов.
  - У телевизора матовый тёплый серо-бежевый металл. Тёмный эспрессо бывает только внутри шкафов.
- **Формы.** Углы и кромки мягко скруглены, столешницы — прямоугольники со скруглёнными углами.
- **Ориентация.** Задняя (пристенная) сторона вверху: изголовье, спинка дивана и кресла,
  задняя стенка шкафа. Передняя сторона, где сиденье, ручки и двери, смотрит вниз.
- **Шкафы** показаны без крышки, сверху видно, что внутри:
  - тёмный эспрессо, ряд вещей на плечиках в кремовых, бежевых, персиковых и оранжевых
    тонах, светлая деревянная штанга поперёк;
  - распашные двери открыты наружу и нарисованы под корпусом: тонкие светлые створки под
    углом 30–80° к фасаду, на свободном конце терракотовая накладка. Вместе створки образуют
    зигзаг из букв «V»;
  - двери не выходят за ширину корпуса.
- **Реквизит** допустим, но скупо: раскрытая книга и чашка на столешнице, монитор и клавиатура
  на письменном столе.
- **Стулья** у столов с изогнутой спинкой из светлого гнутого дерева и сиденьем в овсяной ткани.

## Технические требования

1. **Вид строго сверху**, ортографическая проекция. Никакой перспективы, изометрии или
   ракурса «три четверти». Прямые края предмета параллельны краям картинки.
2. **PNG с прозрачным фоном**: RGBA, 8 бит на канал, sRGB. Не JPG и не WebP: в WebP файлы
   переведёт разработчик.
3. **Задняя (пристенная) сторона вверху.** Ширина W из таблицы идёт по горизонтали (вдоль
   стены), глубина D — по вертикали (от стены в комнату).
4. **Никакого текста.** Нельзя: буквы, цифры, логотипы, водяные знаки, надписи на экранах и
   панелях, «псевдобуквы» в принтах ткани, размерные линии.
5. **Только мягкая контактная тень** у края предмета, не дальше 2–3 % его размера. Падающих
   теней, ореолов и подложек нет. Лучше совсем без тени, чем с серым ореолом.
6. **Длинная сторона 2048 px.** Холст обрезан по предмету, поля не больше 16 px с каждой
   стороны.
7. **Пропорции в пикселях равны реальным пропорциям W × D**, допуск ±2 %. Как проверить:
   ширина предмета в px ÷ высота в px = W ÷ D (это столбец «W/D» в таблице). Мерить габарит
   самого предмета, без тени. Исключения, где часть картинки выходит за габарит, перечислены
   в следующем разделе.
8. **Одна картинка — один размер.** Не растягивайте картинку одного размера под другой: на
   каждый размер из таблицы нужен свой файл.
9. **Без зеркальных дублей.** Левый и правый варианты не нужны, планировщик отражает предмет
   сам.
10. **Все размеры предмета сдаются вместе.** Если у предмета в таблице несколько размеров,
    присылайте все сразу: как только у предмета появляется хотя бы одна картинка, автотест
    требует точную картинку для каждого его стандартного размера. Все размеры одного предмета
    должны выглядеть как одна модель, с той же тканью и теми же деталями. Генерируйте их подряд,
    с одним референсом и, если сервис позволяет, с одним seed.
11. **Один предмет на картинке.** Без комнаты, пола, ковра, людей, животных и растений.

### Что считать габаритом при проверке пропорций

| Тип | Что мерить | Что может выходить за габарит |
| --- | --- | --- |
| Диваны, кресла, столы, стулья, пуф, кроватка, кухонные модули | весь предмет | ничего |
| Кровати | раму: от изголовья (верхний край) до изножья (нижний край), это длина D | одеяло может немного свисать влево и вправо |
| Шкаф с распашными дверями (`wardrobe-large`) | корпус; его верхний край — задняя стенка | открытые двери ниже корпуса; в стороны выходить нельзя |
| Угловой шкаф (`wardrobe-corner`) | квадрат 890 × 890 у верхнего и левого краёв | открытая дверь вправо, примерно на 5–7 % |
| Телевизор | ширину экрана, она равна ширине картинки | подставка выступает вперёд и назад; высота картинки не важна |

## Имена файлов

Шаблон: `<definitionId>-<ширина в мм>[-<глубина в мм>].png`

- `definitionId` — id предмета из таблицы, латиницей, без изменений.
- Глубина добавляется, только если у предмета есть два размера с одинаковой шириной. В этом
  списке таких нет, точные имена даны в таблице.
- У кухонных модулей число уже входит в id: модуль `kitchen-base-600` шириной 600 мм
  называется `kitchen-base-600-600.png`. Это не опечатка.
- Только строчные латинские буквы, цифры и дефис. Без пробелов и приписок вроде `final`, `v2`,
  `(1)`.
- Хеш в имени (как в `-c52c745da43c.webp`) добавит сборка, писать его не нужно.

## Как сдавать

1. Сложите PNG в одну папку без подпапок, назовите её `stilfanya-furniture-ГГГГММДД` (дата
   сдачи) и запакуйте в zip.
2. Положите в ту же папку `generation-log.csv`, по одной строке на файл, с колонками:
   - `file`;
   - `service_model`: сервис и модель с версией;
   - `date`;
   - `author`: кто генерировал;
   - `prompt`: финальный текст целиком;
   - `negative`;
   - `seed`;
   - `reference`: какие картинки загружали как референс;
   - `edits`: что правили руками (обрезка, масштаб, удаление фона, ретушь).
3. Передайте архив разработчику, который подключает картинки. Сами в репозиторий файлы не
   кладите. Разработчик:
   - переведёт их в WebP с длинной стороной 1024 px;
   - допишет их в `furniture-plan-images.json`;
   - заведёт для набора новую группу в `next/image-rights.manifest.json` и запись в
     `docs/image-rights/`.
4. Журнал нужен для записи о правах. В ней честно пишется, что картинки сгенерированы, каким
   сервисом и кем. До генерации проверьте, что условия сервиса разрешают коммерческое
   использование результата.

## Как получить нужные пропорции и прозрачный фон

- **Соотношение сторон.** Генерируйте в ближайшем к цели соотношении, которое поддерживает
  сервис (1:1, 3:2, 4:3, 16:9, 21:9…), с запасом полей, а потом обрежьте по предмету.
- **Мелкая поправка.** Если пропорция предмета отличается от цели не больше чем на 3 %,
  её можно поправить неравномерным масштабированием до допуска ±2 %. Если больше,
  генерируйте заново: растянутая ткань и кривые скругления заметны.
- **Очень вытянутые предметы** (телевизор 11:1 и 14,5:1, диван 2,8:1, шкаф 4:1) генерируйте
  на самом широком доступном холсте. У телевизора важна только ширина экрана.
- **Прозрачный фон.**
  - Если у сервиса есть опция прозрачного фона, включите её.
  - Если нет, замените в общем стиле фразу `on a fully transparent background (PNG with alpha)`
    на `on a plain flat light neutral background`, а фон удалите отдельным инструментом.
  - Проверьте результат на тёмном фоне. По краю не должно остаться светлого ореола, а фон
    между рейками кроватки, под дверями шкафа и в похожих местах тоже должен быть прозрачным.
- **Референс стиля.** Ближе всего к набору A получается генерация с картинкой-референсом
  (style reference или image reference). Подходящий файл указан у каждого предмета, пути
  даны относительно `next/public/images/furniture-20261031/`. Загружайте картинки набора A
  в сторонний сервис, только если это разрешают условия сервиса и договорённость с автором
  набора. Если нет, работайте только с текстом промпта.
- **Негативный промпт.** Если сервис не принимает его отдельным полем, допишите в конец
  промпта `Avoid:` и список.
- **Подсчёт деталей.** Модели плохо считают, поэтому проверяйте число подушек, мест и створок.

## Общий стиль: вставлять в начало каждого промпта

```text
Strict top-down orthographic plan view of one piece of furniture, camera pointing straight down at exactly 90 degrees, no perspective, no vanishing point, no visible side faces, like a cut-out for an architectural floor plan. Photorealistic soft 3D product render, calm contemporary Scandinavian style. Soft even diffuse overhead studio light, slightly warm, gentle shading that shows soft volume; only a faint soft contact shadow hugging the object's edge, no cast shadow. Materials: pale pinkish oak or light maple wood with fine straight grain, blush-sand and dusty-peach woven upholstery with a fine visible weave, apricot and burnt-orange accents, warm taupe brushed metal, deep espresso brown only inside cabinets. Muted warm palette: blush sand, dusty peach, apricot, burnt orange, cream, pale pink oak, warm taupe. Gently rounded corners and soft edges. The back of the object (the side that stands against the wall) is at the TOP of the image, the front faces the bottom. Object centred and filling the frame with only a small even margin, its straight edges parallel to the image borders. Single object isolated on a fully transparent background (PNG with alpha). Clean, minimal, no text.
```

Что задаёт этот блок: строгий вид сверху без перспективы, мягкий фотореалистичный рендер,
тёплый рассеянный свет, едва заметную тень, материалы и палитру набора A, пристенную сторону
вверху, прозрачный фон и отсутствие текста.

Итоговый промпт собирается так: общий стиль, пробел, промпт предмета. Для встроенных
кухонных модулей после стиля вставляется ещё кухонная добавка из раздела P3.

## Общий негативный промпт

```text
perspective, isometric, three-quarter view, angled view, side view, front view, tilted camera, vanishing point, fisheye, visible side faces, room, floor, rug, carpet, wall, interior scene, scenery, gradient background, textured background, frame, border, multiple objects, second copy, mirrored duplicate, people, hands, pets, plants, text, letters, words, numbers, digits, labels, logo, brand name, watermark, signature, dimension lines, arrows, annotations, grid, long cast shadow, hard shadow, offset drop shadow, dark vignette, halo, outline stroke, cartoon, flat vector, line drawing, sketch, low poly, plastic look, glossy chrome, mirror reflections, neon colours, saturated blue, saturated green, cold grey, cropped, cut off edges, distorted proportions, blurry, noisy, JPEG artifacts
```

Что запрещает этот блок: перспективу и ракурсы, интерьер и фон-сцену, дубли и зеркальные
копии, любой текст и логотипы, жёсткие тени, мультяшность, холодные и кислотные цвета.

## Палитра для сверки

Цвета примерные: это средние значения, снятые с картинок набора A. В промпт их вставлять не
нужно, генераторы плохо понимают hex. Они нужны, чтобы сравнить результат с набором.

| Роль | Цвет | Где в наборе A |
| --- | --- | --- |
| Пудрово-бежевая ткань | `#E3CBB8` | пододеяльник двуспальной кровати |
| Пыльно-розовая ткань | `#D4B09F` | кресло |
| Овсяная ткань | `#C2AE9E` | сиденья обеденных стульев |
| Абрикосовый | `#E6AF7C` | отворот одеяла |
| Оранжевый акцент | `#D79867` | подушки на кровати |
| Терракота (ручки, кант) | `#BE6127` | ручки комода |
| Светлое розоватое дерево | `#DFBCA6`–`#CFA58D` | обеденный стол, комод |
| Кремовый | `#E8D6CA` | столешница письменного стола |
| Тёплый серо-бежевый металл | `#BAA9A4`, подставка `#78645F` | телевизор |
| Эспрессо, только внутри шкафов | `#341613` | шкафы |

## Сводная таблица

Приоритеты:

- **P1** — новые предметы и размеры, которые анкета сама ставит в план.
- **P2** — предметы, которые есть в меню каталога, но рисуются символом.
- **P3** — кухня. Сейчас она скрыта: кухонные модули появляются в меню только при
  `NEXT_PUBLIC_KITCHEN_BATH_DESIGN=on`. Их генерируем в последнюю очередь.

Всего 27 файлов. «Холст» — размер готового файла; у шкафов и телевизора он больше габарита
из-за дверей и подставки.

| Приоритет | id | Название | W × D, мм | W/D | Файл | Холст, px |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | `baby-cot` | Детская кроватка | 1250 × 650 | 1,923 | `baby-cot-1250.png` | 2048 × 1065 |
| P1 | `baby-cot` | Детская кроватка | 1300 × 700 | 1,857 | `baby-cot-1300.png` | 2048 × 1103 |
| P1 | `sofa-four` | Диван на четверых | 2800 × 1000 | 2,800 | `sofa-four-2800.png` | 2048 × 731 |
| P1 | `sofa-four` | Диван на четверых | 3000 × 1050 | 2,857 | `sofa-four-3000.png` | 2048 × 717 |
| P1 | `single-bed` | Односпальная кровать | 1200 × 2000 | 0,600 | `single-bed-1200.png` | 1229 × 2048 |
| P1 | `single-bed` | Односпальная кровать | 1400 × 2000 | 0,700 | `single-bed-1400.png` | 1434 × 2048 |
| P1 | `armchair` | Кресло | 900 × 900 | 1,000 | `armchair-900.png` | 2048 × 2048 |
| P1 | `tv` | Телевизор 50″ | 1120 × 100 | 11,2 (экран) | `tv-1120.png` | 2048 × ≈240 |
| P1 | `tv` | Телевизор 65″ | 1450 × 100 | 14,5 (экран) | `tv-1450.png` | 2048 × ≈185 |
| P1 | `wardrobe-large` | Шкаф для одежды, большой | 2400 × 600 | 4,000 (корпус) | `wardrobe-large-2400.png` | корпус 2048 × 512, холст ≈ 2048 × 750 |
| P2 | `dining-table` | Обеденный стол | 1200 × 800 | 1,500 | `dining-table-1200.png` | 2048 × 1365 |
| P2 | `dining-chair` | Обеденный стул | 450 × 500 | 0,900 | `dining-chair-450.png` | 1843 × 2048 |
| P2 | `pouf` | Пуф | Ø500 | 1,000 | `pouf-500.png` | 2048 × 2048 |
| P2 | `wardrobe-corner` | Угловой шкаф для одежды | 890 × 890 | 1,000 (корпус) | `wardrobe-corner-890.png` | корпус 1940 × 1940, холст ≈ 2048 × 1940 |
| P3 | `kitchen-base-600` | Напольный шкаф 60 см | 600 × 600 | 1,000 | `kitchen-base-600-600.png` | 2048 × 2048 |
| P3 | `kitchen-base-400` | Напольный шкаф 40 см | 400 × 600 | 0,667 | `kitchen-base-400-400.png` | 1365 × 2048 |
| P3 | `kitchen-sink` | Мойка с тумбой 80 см | 800 × 600 | 1,333 | `kitchen-sink-800.png` | 2048 × 1536 |
| P3 | `kitchen-cooker` | Плита с духовкой 60 см | 600 × 600 | 1,000 | `kitchen-cooker-600.png` | 2048 × 2048 |
| P3 | `kitchen-dishwasher` | Посудомоечная машина 60 см | 600 × 600 | 1,000 | `kitchen-dishwasher-600.png` | 2048 × 2048 |
| P3 | `kitchen-washer` | Стиральная машина | 600 × 600 | 1,000 | `kitchen-washer-600.png` | 2048 × 2048 |
| P3 | `kitchen-fridge` | Холодильник | 600 × 650 | 0,923 | `kitchen-fridge-600.png` | 1890 × 2048 |
| P3 | `kitchen-fridge-wide` | Холодильник двухдверный | 900 × 700 | 1,286 | `kitchen-fridge-wide-900.png` | 2048 × 1593 |
| P3 | `kitchen-tall` | Шкаф-пенал 60 см | 600 × 600 | 1,000 | `kitchen-tall-600.png` | 2048 × 2048 |
| P3 | `kitchen-island` | Кухонный остров | 1200 × 900 | 1,333 | `kitchen-island-1200.png` | 2048 × 1536 |
| P3 | `kitchen-upper-600` | Навесной шкаф 60 см | 600 × 350 | 1,714 | `kitchen-upper-600-600.png` | 2048 × 1195 |
| P3 | `kitchen-upper-400` | Навесной шкаф 40 см | 400 × 350 | 1,143 | `kitchen-upper-400-400.png` | 2048 × 1792 |
| P3 | `kitchen-hood` | Вытяжка 60 см | 600 × 500 | 1,200 | `kitchen-hood-600.png` | 2048 × 1707 |

## Промпты по предметам

В каждом блоке ниже только часть промпта про сам предмет. Перед ней вставляется общий стиль.

### P1. Новые предметы и размеры, которые выбирает анкета

#### `baby-cot` — Детская кроватка

- Новый предмет каталога. Длинная сторона стоит у стены (вверху), изголовье у левого или
  правого торца, это не важно.
- Размеры: 1250 × 650 мм (W/D 1,923) и 1300 × 700 мм (W/D 1,857). Сдаются вместе.
- Референс: `child-bed-800-bec3445b4c45.webp` для рамы, `double-bed-1600-4a23c0f6896d.webp`
  для палитры текстиля.
- Что на картинке: кроватка с реечными бортиками из светлой берёзы, кремовая простыня в
  редкий мелкий персиковый горошек, у одного торца сложенный абрикосовый плед. Без подушки,
  бамперов, игрушек и балдахина: так безопасно для младенца, и так кроватку не спутать с
  обычной кроватью.

`baby-cot-1250.png`

```text
A baby cot (infant crib) for a newborn, outer frame 1250 mm wide and 650 mm deep, outline exactly 1.92 : 1 (almost twice as wide as deep), one long side along the top edge of the image. Pale birch frame: slim rounded top rails on all four sides and slightly thicker rounded corner posts; along the inner edge of the rails a neat row of evenly spaced round wooden slats is just visible. Inside, a flat mattress with a smooth fitted cream cotton sheet with a sparse pattern of tiny peach and terracotta dots. A neatly folded apricot knitted baby blanket lies across the right end. No pillow, no bumper pads, no toys, no canopy, nothing hanging over the rails.
```

`baby-cot-1300.png`

```text
A baby cot (infant crib), a slightly larger model of the same design, outer frame 1300 mm wide and 700 mm deep, outline exactly 1.86 : 1, one long side along the top edge of the image. Pale birch frame: slim rounded top rails on all four sides and slightly thicker rounded corner posts; along the inner edge of the rails a neat row of evenly spaced round wooden slats is just visible. Inside, a flat mattress with a smooth fitted cream cotton sheet with a sparse pattern of tiny peach and terracotta dots. A neatly folded apricot knitted baby blanket lies across the right end. No pillow, no bumper pads, no toys, no canopy, nothing hanging over the rails.
```

#### `sofa-four` — Диван на четверых (прямой)

- Новый предмет каталога: прямой диван. Угловой `sofa-four-left` уже есть, его не трогаем.
- Размеры: 2800 × 1000 мм (W/D 2,8) и 3000 × 1050 мм (W/D 2,857). Сдаются вместе.
- Референс: `sofa-three-2200-7a5efc3efe35.webp`, `sofa-four-left-2200-94538f6c15ef.webp`.
- Что на картинке: тот же диван, что «на троих» из набора, только на четыре места. Четыре
  пухлые спинки в ряд, четыре одинаковые подушки сиденья, толстые скруглённые подлокотники,
  пудрово-бежевая рогожка, терракотовый кант.

`sofa-four-2800.png`

```text
A long straight four-seat sofa, 2800 mm wide and 1000 mm deep, outline exactly 2.8 : 1, backrest along the top edge, seats facing the bottom. Soft modern sofa in the same family as a rounded modular sofa: four plump rounded back cushions in one row along the top, four equal square seat cushions below them, thick rounded armrests at the left and right ends running the full depth. Blush-sand woven upholstery with a fine visible weave, thin burnt-orange piping along the cushion seams and around the outer frame. Cushions slightly puffy with soft natural creases. Symmetrical, exactly four seats.
```

`sofa-four-3000.png`

```text
A long straight four-seat sofa, the same model in a larger size, 3000 mm wide and 1050 mm deep, outline exactly 2.86 : 1, backrest along the top edge, seats facing the bottom. Soft modern sofa in the same family as a rounded modular sofa: four plump rounded back cushions in one row along the top, four equal square seat cushions below them, thick rounded armrests at the left and right ends running the full depth. Blush-sand woven upholstery with a fine visible weave, thin burnt-orange piping along the cushion seams and around the outer frame. Cushions slightly puffy with soft natural creases. Symmetrical, exactly four seats.
```

#### `single-bed` — Односпальная кровать, 1200 и 1400

- Сейчас эти размеры берут картинку 1000 мм и растягивают её. Размер 1400 × 2000 анкета даёт
  каждому ребёнку от трёх лет.
- Размеры: 1200 × 2000 мм (W/D 0,6) и 1400 × 2000 мм (W/D 0,7). Сдаются вместе.
- Габарит: рама от изголовья до изножья. Одеяло может немного свисать по бокам.
- Референс: `single-bed-900-c52c745da43c.webp`, `single-bed-1000-7a1f6abbf3ee.webp`.
- Что на картинке: такая же кровать, как 900 и 1000 из набора. Белое матовое изголовье,
  абрикосовая подушка и вафельная овсяная подушка, стёганое вафельное одеяло с отворотом, под
  которым видна абрикосовая простыня.

`single-bed-1200.png`

```text
A single bed (one-and-a-half size), frame 1200 mm wide and 2000 mm long, outline exactly 3 : 5 (width : length), headboard along the top edge, foot at the bottom edge. A low off-white matte headboard panel across the full width at the top and thin off-white side rails. At the head, a wide apricot pillow lying flat with a smaller oatmeal waffle-knit pillow on top of it. A quilted oatmeal waffle-knit duvet with stitched vertical channels covers the bed from below the pillows to the foot; its top edge is folded back, showing an apricot sheet. The duvet may drape slightly over the left and right sides; the headboard and the foot end define the full length.
```

`single-bed-1400.png`

```text
A wide single bed, the same model in a larger size, frame 1400 mm wide and 2000 mm long, outline exactly 7 : 10 (width : length), headboard along the top edge, foot at the bottom edge. A low off-white matte headboard panel across the full width at the top and thin off-white side rails. At the head, two apricot pillows side by side lying flat, with one smaller oatmeal waffle-knit pillow in front of them. A quilted oatmeal waffle-knit duvet with stitched vertical channels covers the bed from below the pillows to the foot; its top edge is folded back, showing an apricot sheet. The duvet may drape slightly over the left and right sides; the headboard and the foot end define the full length.
```

#### `armchair` — Кресло, 900 × 900

- Это размер кресла по умолчанию. Сейчас он берёт картинку 800 или 1000 мм.
- Размер: 900 × 900 мм (W/D 1,0).
- Референс: `armchair-1000-2f340a8cb12e.webp`, `armchair-800-4c5fc28336f7.webp`.
- Что на картинке: то же кресло, что в наборе. Толстая спинка, два пухлых подлокотника,
  квадратное сиденье, однотонная пыльно-розовая рогожка. Без канта и без пледа.

`armchair-900.png`

```text
A soft upholstered lounge armchair, 900 × 900 mm, exactly square outline, backrest along the top edge, seat opening towards the bottom. A thick rounded back cushion across the top, two plump rounded armrests running down the left and right sides, a wide square seat cushion between them. Solid dusty-blush woven fabric with a fine visible weave, tone-on-tone seams, no piping, no pattern, no throw or pillow.
```

#### `tv` — Телевизор, 1120 и 1450

- Анкета ставит экран 50″ шириной 1120 мм или 65″ шириной 1450 мм. Сейчас оба растягивают
  картинку 750 мм.
- Размеры: 1120 × 100 мм и 1450 × 100 мм.
- Габарит: точной должна быть только ширина экрана, она равна ширине картинки. Подставка
  выступает вперёд и назад, высота картинки не важна.
- Референс: `tv-750-94c4f82cd3d6.webp`.
- Что на картинке: тонкая длинная полоса экрана из матового серо-бежевого металла и по центру
  небольшая прямоугольная пластина подставки чуть темнее. Изображения на экране нет.

`tv-1120.png`

```text
A flat 50-inch television seen from directly above, screen 1120 mm wide. From above the screen is only a very thin long horizontal slab of warm taupe brushed metal with softly rounded ends, about 40 mm thick, spanning the full width of the image. Centred under it, a small flat rectangular stand plate in slightly darker taupe metal, about 200 mm wide and 130 mm deep, protruding a little in front of and behind the slab. Nothing else: no cables, no screen content, no logo.
```

`tv-1450.png`

```text
A flat 65-inch television seen from directly above, screen 1450 mm wide. From above the screen is only a very thin long horizontal slab of warm taupe brushed metal with softly rounded ends, about 40 mm thick, spanning the full width of the image. Centred under it, a small flat rectangular stand plate in slightly darker taupe metal, about 200 mm wide and 130 mm deep, protruding a little in front of and behind the slab. Nothing else: no cables, no screen content, no logo.
```

#### `wardrobe-large` — Шкаф для одежды, большой, 2400

- Анкета подбирает большой шкаф шириной от 1550 до 2400 мм. Сейчас есть картинка только для
  2000 мм.
- Размер: 2400 × 600 мм, корпус W/D 4,0.
- Габарит: корпус, его верхний край — задняя стенка. Открытые двери рисуются ниже корпуса и
  не выходят за его ширину.
- Референс: `wardrobe-large-2000-8e7f943d1026.webp`.
- Что на картинке: шкаф без крышки. Внутри эспрессо и длинный ряд вещей на плечиках, поперёк
  светлая штанга. Под корпусом зигзагом открыты шесть тонких створок с терракотовыми
  накладками.

`wardrobe-large-2400.png`

```text
A large hinged-door wardrobe seen from directly above with its top removed so the interior is visible. The cabinet is 2400 mm wide and 600 mm deep, its outline exactly 4 : 1, its back wall along the top edge. A thick pale birch frame with generously rounded outer corners; deep espresso-brown interior; about 24 garments on wooden hangers in one long row on a thin hanging rail near the back, in cream, oatmeal, sand, peach and burnt-orange tones; a pale wooden rod runs across the cabinet in front of the garments. Below the cabinet, outside its outline, the swing doors are drawn open into the room: six thin pale-wood door leaves at 30 to 70 degrees to the front, each with a small burnt-orange handle tip at its free end, forming a zigzag of V shapes. The open doors stay within the cabinet's width and never stick out past its left or right side.
```

### P2. Есть в меню, но рисуются символом

#### `dining-table` — Обеденный стол

- Размер: 1200 × 800 мм (W/D 1,5). Стол без стульев, стулья ставятся отдельно.
- Референс: `dining-rect-six-074e73ec86d8.webp` (стол из этого комплекта).
- Что на картинке: столешница из светлого розоватого дуба со скруглёнными углами, текстура
  вдоль длинной стороны, на столе небольшая кремовая миска с двумя апельсинами.

`dining-table-1200.png`

```text
A rectangular dining table for four, without chairs, tabletop 1200 mm wide and 800 mm deep, outline exactly 3 : 2. Solid pale pinkish oak top with fine straight grain running left to right, softly rounded corners, a thin slightly darker edge. Legs hidden under the top. A small cream ceramic bowl with two oranges stands slightly off-centre; otherwise the top is clear.
```

#### `dining-chair` — Обеденный стул

- Размер: 450 × 500 мм (W/D 0,9). Спинка вверху.
- Референс: `dining-rect-six-074e73ec86d8.webp` (стулья из этого комплекта).
- Что на картинке: стул из комплекта обеденной группы. Изогнутая спинка из светлого гнутого
  дерева, сиденье в овсяной ткани, по углам чуть видны ножки.

`dining-chair-450.png`

```text
A single dining chair, 450 mm wide and 500 mm deep, outline exactly 9 : 10, backrest along the top edge, seat front towards the bottom. Scandinavian bentwood design: a curved pale birch backrest rail across the top, a softly rounded square seat upholstered in oatmeal woven fabric with a fine visible weave, the tips of four pale wooden legs just visible at the corners of the seat.
```

#### `pouf` — Пуф

- Размер: Ø500 мм, ровный круг.
- Референс: `armchair-1000-2f340a8cb12e.webp` для ткани, `sofa-three-2200-7a5efc3efe35.webp`
  для канта.
- Что на картинке: круглый пухлый пуф в абрикосово-персиковой рогожке, по краю терракотовый
  кант, в центре обтянутая пуговица.

`pouf-500.png`

```text
A round upholstered pouf (ottoman), 500 mm in diameter, a perfect circle. A plump soft top in apricot-peach woven fabric with a fine visible weave, a thin burnt-orange piping around the top edge, a small fabric-covered button in the centre with gentle soft radial folds. Nothing else.
```

#### `wardrobe-corner` — Угловой шкаф для одежды

- Размер: 890 × 890 мм. Шкаф стоит в углу, у стен сверху и слева.
- Форма: пятиугольник. Две стороны по 890 мм вдоль стен (верхний и левый края картинки), две
  короткие скошенные боковины и длинный диагональный фасад, который смотрит вправо-вниз.
  Повторяет линейный символ в планировщике.
- Габарит: квадрат 890 × 890 у верхнего и левого краёв. Открытая дверь может выступать вправо
  примерно на 5–7 %.
- Референс: `wardrobe-medium-1500-894bcb74e4c6.webp`, `wardrobe-small-700-81e746c880ae.webp`.
- Что на картинке: угловой шкаф без крышки, внутри эспрессо и вещи на плечиках вдоль
  диагонального фасада. Одна дверь у нижнего левого конца фасада открыта вправо, на ней
  терракотовая накладка. Вариант с зеркальной формой не нужен.

`wardrobe-corner-890.png`

```text
A corner wardrobe seen from directly above with its top removed so the interior is visible, standing in the top-left corner of a room. Its two back sides run along the top edge and the left edge of the image, each 890 mm long, so its footprint fits an exact 890 × 890 mm square. The front is cut diagonally: a short slanted side panel at the right end of the top side, a short slanted side panel at the bottom end of the left side, and a long diagonal front between them facing the bottom-right corner. Thick pale birch frame with rounded edges, deep espresso-brown interior, garments on wooden hangers in cream, sand, peach and burnt-orange hanging on a rail parallel to the diagonal front. One door hinged at the lower-left end of the diagonal front, swung open about 90 degrees into the room towards the right: a thin pale-wood leaf with a small burnt-orange handle tip at its free end. Everything outside the cabinet, except the open door, is transparent.
```

### P3. Кухня (сейчас скрыта флагом `NEXT_PUBLIC_KITCHEN_BATH_DESIGN`)

Кухонные модули ставятся в линию вплотную друг к другу, поэтому у встроенных модулей углы
прямые, а не скруглённые. Иначе между соседями будут щели. У всех напольных модулей одна и та
же столешница: тёплый кремовый матовый кварц. У высоких и навесных шкафов верх из светлого
розоватого дуба, у техники — тёплая белая эмаль. Так модули различаются на плане.

Референсы для всей кухни: `dresser-900-16d48dd73331.webp` (дерево), `tv-750-94c4f82cd3d6.webp`
(металл), `coffee-table-rect-1000-1e9276400c41.webp` (реквизит).

**Кухонная добавка.** Вставлять после общего стиля для всех модулей, кроме острова,
стиральной машины и холодильников (это отдельно стоящие предметы со скруглёнными углами):

```text
Built-in kitchen module from a fitted kitchen run: crisp square corners and perfectly straight left and right edges so that neighbouring modules join seamlessly.
```

Навесные шкафы и вытяжка висят над столешницей, и в планировщике они рисуются полупрозрачными
поверх напольных модулей. Непрозрачная картинка закроет то, что под ней. Перед генерацией
`kitchen-upper-600`, `kitchen-upper-400` и `kitchen-hood` уточните у разработчика, нужны ли
они картинками: возможно, они останутся линиями.

#### `kitchen-base-600` — Напольный шкаф 60 см

- Размер 600 × 600 мм (W/D 1,0). На картинке пустая кремовая кварцевая столешница с чуть
  более тёмной передней кромкой.

`kitchen-base-600-600.png`

```text
A kitchen base cabinet seen from directly above, so only its worktop is visible: 600 × 600 mm, exactly square. Warm cream matte quartz worktop with a very faint fine speckle, a thin slightly darker front edge at the bottom. Empty surface, nothing on it.
```

#### `kitchen-base-400` — Напольный шкаф 40 см

- Размер 400 × 600 мм (W/D 0,667). На картинке такая же столешница, как у модуля 60 см, только
  уже.

`kitchen-base-400-400.png`

```text
A narrow kitchen base cabinet seen from directly above, so only its worktop is visible: 400 mm wide and 600 mm deep, outline exactly 2 : 3. Warm cream matte quartz worktop with a very faint fine speckle, a thin slightly darker front edge at the bottom. Empty surface, nothing on it.
```

#### `kitchen-sink` — Мойка с тумбой 80 см

- Размер 800 × 600 мм (W/D 1,333). На картинке столешница с врезной прямоугольной мойкой из
  серо-бежевой матовой стали, смеситель у задней кромки.

`kitchen-sink-800.png`

```text
A sink unit seen from directly above: 800 mm wide and 600 mm deep, outline exactly 4 : 3. Warm cream matte quartz worktop with a very faint fine speckle and an inset single rectangular sink bowl with softly rounded inner corners in warm taupe brushed steel, centred left to right and set slightly towards the front, with a round drain; a slim warm taupe metal mixer tap mounted behind the bowl near the top (back) edge, its spout reaching over the bowl.
```

#### `kitchen-cooker` — Плита с духовкой 60 см

- Размер 600 × 600 мм (W/D 1,0). На картинке тёмная тёпло-графитовая стеклокерамика с
  четырьмя тонкими кольцами конфорок. Без надписей и цифр.

`kitchen-cooker-600.png`

```text
A cooker seen from directly above: 600 × 600 mm, exactly square. The top is a flush dark warm-graphite glass-ceramic hob panel framed by a narrow warm taupe metal border, with four circular cooking zones drawn as thin subtle rings, two larger and two smaller. No knobs with markings, no labels, no numbers, no display.
```

#### `kitchen-dishwasher` — Посудомоечная машина 60 см

- Размер 600 × 600 мм (W/D 1,0). На картинке та же столешница, что у напольного шкафа, а вдоль
  передней кромки, внутри габарита, тонкая серо-бежевая металлическая полоска: по ней
  посудомойку отличают от шкафа.

`kitchen-dishwasher-600.png`

```text
A kitchen worktop section above a built-in dishwasher, seen from directly above: 600 × 600 mm, exactly square. Warm cream matte quartz worktop with a very faint fine speckle, with a slim full-width warm taupe metal strip along the front (bottom) edge, kept inside the square outline. Nothing on the surface.
```

#### `kitchen-washer` — Стиральная машина

- Размер 600 × 600 мм (W/D 1,0). Это отдельно стоящая техника, кухонная добавка не нужна.
- На картинке верх стиральной машины в тёплой белой эмали, вдоль передней кромки панель с
  одной круглой ручкой и лотком для порошка. Без надписей и дисплея.

`kitchen-washer-600.png`

```text
A freestanding front-loading washing machine seen from directly above: 600 × 600 mm, exactly square. Smooth warm-white enamel top panel with softly rounded edges; along the front (bottom) edge, inside the outline, a narrow control strip with one round warm taupe knob and a small detergent drawer front. No text, no numbers, no display, no logo.
```

#### `kitchen-fridge` — Холодильник

- Размер 600 × 650 мм (W/D 0,923). Это высокий отдельно стоящий предмет, кухонная добавка не
  нужна.
- На картинке верх холодильника в тёплой белой эмали, у фасада тонкая линия двери, справа у
  передней кромки ручка, вдоль задней кромки вентиляционная щель.

`kitchen-fridge-600.png`

```text
The top of a tall freestanding refrigerator seen from directly above: 600 mm wide and 650 mm deep, outline exactly 12 : 13. Smooth warm-white enamel top with softly rounded corners, a fine gap line about 60 mm from the front edge where the door begins, a slim warm taupe metal handle visible along the front edge on the right, a narrow darker ventilation slot along the back (top) edge.
```

#### `kitchen-fridge-wide` — Холодильник двухдверный

- Размер 900 × 700 мм (W/D 1,286). Это высокий отдельно стоящий предмет, кухонная добавка не
  нужна.
- На картинке верх двухдверного холодильника: линия дверей у фасада, разделённая посередине,
  две вертикальные ручки по сторонам от разделения.

`kitchen-fridge-wide-900.png`

```text
The top of a tall side-by-side two-door refrigerator seen from directly above: 900 mm wide and 700 mm deep, outline exactly 9 : 7. Smooth warm-white enamel top with softly rounded corners, a fine gap line about 70 mm from the front edge where the doors begin, split in the middle into two doors, two slim vertical warm taupe metal handles visible at the front edge on either side of the split, a narrow darker ventilation slot along the back (top) edge.
```

#### `kitchen-tall` — Шкаф-пенал 60 см

- Размер 600 × 600 мм (W/D 1,0). Это высокий предмет.
- На картинке верх пенала из светлого розоватого дуба с тонкой линией двери у фасада.

`kitchen-tall-600.png`

```text
The top of a tall kitchen pantry cabinet seen from directly above: 600 × 600 mm, exactly square. Plain pale pinkish oak top panel with fine straight grain running left to right, a thin door gap line near the front (bottom) edge. Nothing on top.
```

#### `kitchen-island` — Кухонный остров

- Размер 1200 × 900 мм (W/D 1,333). Остров стоит отдельно, поэтому углы скруглены и кухонная
  добавка не нужна.
- На картинке кремовая кварцевая столешница, у угла миска с двумя апельсинами.

`kitchen-island-1200.png`

```text
A freestanding kitchen island seen from directly above: 1200 mm wide and 900 mm deep, outline exactly 4 : 3. Warm cream matte quartz worktop with a very faint fine speckle and softly rounded corners, a thin slightly darker edge all around. A small cream ceramic bowl with two oranges near the upper right corner. Nothing else on the surface.
```

#### `kitchen-upper-600` — Навесной шкаф 60 см

- Размер 600 × 350 мм (W/D 1,714). Перед генерацией уточните у разработчика, нужна ли картинка
  (см. начало раздела P3).
- На картинке верх навесного шкафа из светлого розоватого дуба с линией двери у фасада.

`kitchen-upper-600-600.png`

```text
The top of a wall-mounted kitchen cabinet seen from directly above: 600 mm wide and 350 mm deep, outline exactly 12 : 7. Plain pale pinkish oak top panel with fine straight grain running left to right, a thin door gap line along the front (bottom) edge. Nothing else.
```

#### `kitchen-upper-400` — Навесной шкаф 40 см

- Размер 400 × 350 мм (W/D 1,143). Перед генерацией уточните у разработчика, нужна ли картинка.
- На картинке такой же верх, как у навесного шкафа 60 см, только уже.

`kitchen-upper-400-400.png`

```text
The top of a narrow wall-mounted kitchen cabinet seen from directly above: 400 mm wide and 350 mm deep, outline exactly 8 : 7. Plain pale pinkish oak top panel with fine straight grain running left to right, a thin door gap line along the front (bottom) edge. Nothing else.
```

#### `kitchen-hood` — Вытяжка 60 см

- Размер 600 × 500 мм (W/D 1,2). Перед генерацией уточните у разработчика, нужна ли картинка.
- На картинке плоский козырёк из серо-бежевой матовой стали и короб воздуховода по центру
  у задней кромки. Без логотипа и кнопок.

`kitchen-hood-600.png`

```text
A wall-mounted cooker hood seen from directly above: 600 mm wide and 500 mm deep, outline exactly 6 : 5. A flat rectangular canopy in warm taupe brushed metal with softly rounded front corners and a thin seam along the front edge, a narrow rectangular chimney duct box centred against the back (top) edge. No logo, no buttons, no text.
```

## Чек-лист перед отправкой

Проверьте каждый файл:

- [ ] **Имя** точно как в сводной таблице, формат PNG, есть альфа-канал (RGBA).
- [ ] **Ориентация.** Пристенная сторона вверху: изголовье, спинка, задняя стенка шкафа,
      длинная сторона кроватки. У углового шкафа стены сверху и слева.
- [ ] **Вид строго сверху.** Не видно боковых граней и ножек сбоку, нет точки схода, прямые
      края параллельны краям картинки.
- [ ] **Пропорции.** Габарит предмета без тени (с учётом исключений: двери, подставка, одеяло)
      даёт ширину ÷ высоту, равную значению W/D из таблицы, с точностью ±2 %.
- [ ] **Размер.** Длинная сторона 2048 px, поля не больше 16 px, предмет нигде не обрезан.
- [ ] **Прозрачность.** На тёмном и на клетчатом фоне нет светлого или серого ореола и
      остатков фона. Фон прозрачный и внутри: между рейками, под дверями, вокруг ножек.
- [ ] **Тень** мягкая и короткая, только у края предмета, без падающей тени в сторону.
- [ ] **Текст.** Нет букв, цифр, логотипов, водяных знаков, надписей на технике и
      «псевдобукв» в принтах.
- [ ] **Палитра.** Если поставить картинку рядом с её референсом из набора A на одном фоне,
      она выглядит как часть того же набора: тёплые пудровые и персиковые тона, терракотовые
      акценты, светлое розоватое дерево. Нет холодного серого, синего, зелёного, хрома и неона.
- [ ] **Один предмет.** Нет комнаты, пола, ковра, людей, животных и растений.
- [ ] **Нет зеркальной копии** и левого или правого варианта того же предмета.
- [ ] **Детали правдоподобны.**
  - У дивана ровно четыре места.
  - У кроватки нет подушки, бамперов и игрушек.
  - Двери шкафа не выходят за ширину корпуса.
  - На плите и технике нет надписей.
  - У встроенных кухонных модулей прямые углы (скруглены только у острова, стиральной
    машины и холодильников).
- [ ] **Все размеры предмета** сданы вместе и выглядят как одна модель: та же ткань, те же
      детали, тот же свет.
- [ ] **Журнал.** В `generation-log.csv` есть строка на каждый файл с финальным промптом,
      сервисом, моделью и правками.

## Промпты для ChatGPT на русском: угловой шкаф и пуф

Эти два промпта написаны по-русски для генерации картинок в ChatGPT. Каждый промпт
самодостаточный: общий стиль уже вписан в текст, отдельно вставлять блоки «Общий стиль» и
«Общий негативный промпт» не нужно. Технические требования, имена файлов и чек-лист те же,
что выше.

Стиль описан по готовым картинкам набора A:

- шкафы `wardrobe-small-600`, `wardrobe-small-700` и `wardrobe-medium-900`;
- кресла `armchair-800` и `armchair-1000`, диваны;
- тумба `bedside-table-400` и комоды.

В них корпус из светлого розоватого дерева со скруглёнными кромками, внутри шкафа тёмный
эспрессо, одежда на плечиках в кремовых, бежевых, персиковых и оранжевых тонах, светлая
деревянная штанга. Двери нарисованы тонкими светлыми створками с терракотовой накладкой на
конце. Ткань мягкая, пудрово-персиковая, с тонким плетением. Тень мягкая и короткая, фон
прозрачный.

Как работать в ChatGPT:

1. Если можно, приложите к сообщению референс из набора A (файлы указаны у каждого
   предмета). Это допустимо, только если условия сервиса и договорённость с автором набора
   разрешают загружать эти картинки.
2. Вставьте промпт целиком.
3. Если фон получился не прозрачным, попросите: «Сделай фон полностью прозрачным, PNG с
   альфа-каналом, ничего не меняя в предмете». Если и так не выходит, удалите фон отдельным
   инструментом.
4. Если появились перспектива, боковые грани, текст или лишние предметы, не правьте
   картинку. Начните новый чат и повторите промпт с фразой «строго вид сверху, без
   перспективы».
5. Обрежьте холст по предмету и сохраните PNG с длинной стороной 2048 px. Проверьте
   пропорции по таблице: угловой шкаф 1 : 1 по корпусу, пуф 1 : 1.

### `wardrobe-corner` — Угловой шкаф, 890 × 890 мм (ChatGPT, по-русски)

- Форма из чертежа `Мебель набор.dwg`. Шкаф стоит в углу: задние стенки по 890 мм идут вдоль
  верхнего и левого краёв картинки.
- Правая боковина короче, примерно половина стороны. От её нижнего конца к нижнему концу
  левой стенки идёт скошенный фасад с одной распашной дверью. Получается пятиугольник,
  вписанный в квадрат 890 × 890, срезанный угол смотрит вправо вниз.
- Внутри штанга с одеждой на плечиках, как в обычных шкафах набора.
- Референс: `wardrobe-small-700-81e746c880ae.webp` (одна дверь), `wardrobe-medium-900-29717b5cc475.webp`.
- Файл: `wardrobe-corner-890.png`.

```text
Сгенерируй фотореалистичный мягкий 3D-рендер одного предмета мебели: угловой платяной шкаф, вид строго сверху, ортографическая проекция, камера смотрит вертикально вниз под углом ровно 90°, без перспективы, без точки схода, боковые грани не видны — как вырезка для архитектурного плана квартиры.

Форма шкафа. Шкаф стоит в левом верхнем углу комнаты. Две задние стенки, каждая длиной 890 мм, идут вдоль верхнего и вдоль левого края картинки и сходятся в левом верхнем углу под прямым углом. Справа от верхней стенки — короткая прямая боковина, она спускается вниз примерно на половину высоты шкафа. От её нижнего конца к нижнему концу левой стенки идёт прямой скошенный фасад, он смотрит вправо вниз, в комнату. В плане получается пятиугольник, вписанный в квадрат 890 × 890 мм; правый нижний угол квадрата срезан фасадом. Ширина и высота корпуса на картинке одинаковые.

Шкаф показан без крышки, сверху видно, что внутри. Корпус — толстая рамка из светлого розоватого дуба или клёна с тонкой прямой текстурой, все кромки и углы мягко скруглены. Внутри глубокий тёмно-коричневый цвет эспрессо. Поперёк внутреннего пространства, параллельно скошенному фасаду, висит светлая деревянная штанга, на ней плотный ряд вещей на деревянных плечиках: рубашки и свитера в кремовых, песочных, бежевых, персиковых и жжёно-оранжевых тонах, с мягкими складками ткани.

Дверь одна, распашная, во всю ширину скошенного фасада. Петли у нижнего левого конца фасада, дверь открыта примерно на 90° наружу, в комнату, вправо вниз: тонкая светлая деревянная створка со скруглёнными краями, на её свободном конце маленькая терракотовая ручка-накладка. Открытая дверь может выходить за квадрат корпуса совсем немного, вверх и влево ничего не выступает.

Свет мягкий, рассеянный, чуть тёплый, сверху; объём читается только по мягкой светотени на одежде и кромках. Тень едва заметная, короткая, только у самого края корпуса, без падающей тени в сторону. Палитра приглушённая и тёплая: светлое розоватое дерево, эспрессо, крем, песок, персик, абрикос, терракота. Спокойный современный скандинавский стиль, как в наборе картинок мебели «вид сверху» для планировщика.

Один предмет на полностью прозрачном фоне (PNG с альфа-каналом). Квадратный холст 1:1, шкаф по центру и занимает почти весь кадр с небольшими ровными полями, задние стенки строго параллельны краям картинки. Всё вне корпуса и открытой двери прозрачно.

Нельзя: перспектива, изометрия, вид три четверти, видимые боковые стенки или ножки, пол, ковёр, стены комнаты, другие предметы, люди, растения, зеркальная копия шкафа, вторая дверь, текст, буквы, цифры, размерные линии, логотипы, водяные знаки, жёсткие или длинные тени, ореол вокруг предмета, мультяшный или векторный стиль, холодный серый, синий, зелёный, хром, неон.
```

### `pouf` — Пуф, Ø500 мм (ChatGPT, по-русски)

- Ровный круг Ø500 мм, мягкий, той же ткани, что кресла и диваны набора.
- Он должен отличаться от круглого кофейного столика (`coffee-table-500`, гладкий
  персиковый круг). У пуфа видны плетение ткани, пухлый объём, кант и пуговица в центре.
- Референс: `armchair-1000-2f340a8cb12e.webp` для ткани и цвета, `sofa-three-2200-7a5efc3efe35.webp`
  для канта.
- Файл: `pouf-500.png`.

```text
Сгенерируй фотореалистичный мягкий 3D-рендер одного предмета мебели: круглый мягкий пуф, вид строго сверху, ортографическая проекция, камера смотрит вертикально вниз под углом ровно 90°, без перспективы, без точки схода, боковые стенки и ножки не видны — как вырезка для архитектурного плана квартиры.

Пуф диаметром 500 мм, в плане идеально ровный круг. Верх пухлый и мягкий, слегка выпуклый к центру, обтянут пудрово-персиковой тканью — рогожкой или букле с тонким заметным плетением, как обивка мягких кресел. По внешнему краю верха идёт тонкий терракотовый кант. В центре маленькая пуговица, обтянутая той же тканью, от неё к краю расходятся едва заметные мягкие радиальные складки. Ткань у края чуть темнее и плотнее, к центру светлее, объём читается только по мягкой светотени. Без декоративных подушек, пледов, ручек и швов-рисунков.

Свет мягкий, рассеянный, чуть тёплый, сверху. Тень едва заметная, короткая, только у самого края круга, без падающей тени в сторону. Палитра приглушённая и тёплая: пудрово-бежевый, пыльный персик, абрикос, терракота, крем. Спокойный современный скандинавский стиль, как в наборе картинок мебели «вид сверху» для планировщика.

Один предмет на полностью прозрачном фоне (PNG с альфа-каналом). Квадратный холст 1:1, пуф по центру и занимает почти весь кадр с небольшими ровными полями. Всё вне круга прозрачно.

Нельзя: перспектива, изометрия, вид три четверти, видимые бока или ножки, овал вместо круга, пол, ковёр, комната, другие предметы, люди, животные, растения, вторая копия, текст, буквы, цифры, логотипы, водяные знаки, жёсткие или длинные тени, ореол вокруг предмета, глянец, кожа, мультяшный или векторный стиль, холодный серый, синий, зелёный, неон.
```
