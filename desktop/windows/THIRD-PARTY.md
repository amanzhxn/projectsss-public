# Титан: сторонние компоненты

* **FFmpeg 9.1, FFprobe, x264 и zlib.** Отдельные исполняемые файлы в resources/bin.
  Титан вызывает их как CLI, а не связывает себя с ними. Сборка с libx264
  распространяется по GPL; нет библиотек, требующих --enable-nonfree.
  Точные исходные архивы, скрипт сборки без патчей, настройки, хеши и лицензии
  лежат в resources/third-party/ffmpeg. Исходники: https://ffmpeg.org/releases/
  https://deb.debian.org/debian/pool/main/x/x264/ (неизменённый upstream tarball),
  https://zlib.net/.
* **Electron / Chromium.** Версия Electron указана в BUILD-INFO.json.
  Неизменённые лицензия Electron и LICENSES.chromium.html находятся рядом с
  Titan.exe. Исходники: https://github.com/electron/electron/releases и
  https://chromium.googlesource.com/chromium/src/.
* **Remotion, включая compositor.** Используется неизменённый npm-релиз.
  Схема компиляции, патчи и проверяемые входы сборки FFmpeg:
  https://github.com/remotion-dev/remotion/tree/v4.0.549/packages/compositor/ffmpeg.
  Версия и репозиторий пакета указаны в resources/app/package-lock.json.
  Лицензии поставляются внутри npm-пакетов. Условия Remotion применяются и
  к локальному экспорту: https://www.remotion.dev/docs/license.
* **Остальные npm-зависимости, Manrope и медиа шаблонов.** Лицензии пакетов
  находятся в resources/app/node_modules, исходные данные о версиях — в
  package-lock.json. Лицензия Manrope поставляется рядом со шрифтом;
  источники медиа шаблонов перечислены в README приложения.
