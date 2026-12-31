@echo off
title Bedrock MITM
cd /d "%~dp0"
if not exist "package.json" goto notextracted
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(parseInt(process.versions.node) >= 20 ? 0 : 1)"
if errorlevel 1 goto oldnode
if exist "node_modules\@roamhq\wrtc" goto run
echo Premiere utilisation : telechargement des composants.
echo Cela peut prendre quelques minutes, ne fermez pas cette fenetre.
echo.
call npm install
if errorlevel 1 goto failed

:run
call npm run dev
pause
exit /b

:notextracted
echo Extrayez d'abord le fichier ZIP : clic droit dessus, puis "Extraire tout".
echo Relancez ensuite ce fichier depuis le dossier extrait.
pause
exit /b 1

:nonode
echo Node.js n'est pas installe.
echo Telechargez la version LTS ici : https://nodejs.org/fr/download
echo Installez-la, puis relancez ce fichier.
pause
exit /b 1

:oldnode
echo Votre version de Node.js est trop ancienne.
echo Telechargez la version LTS ici : https://nodejs.org/fr/download
echo Installez-la, puis relancez ce fichier.
pause
exit /b 1

:failed
echo.
echo L'installation a echoue. Verifiez votre connexion Internet, puis relancez ce fichier.
pause
exit /b 1
