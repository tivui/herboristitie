// Herboristitie — exécutable autonome (on premise).
// Sert l'interface web embarquée sur le réseau local, pour PC et mobile.
// Aucune base de données, aucun fichier écrit, aucun cookie : seule la consultation en mémoire du navigateur.
package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const version = "1.2.0"

//go:embed static
var staticFiles embed.FS

func main() {
	port := flag.Int("port", 8420, "port d'écoute")
	localOnly := flag.Bool("local", false, "n'accepter que les connexions de cet ordinateur (pas d'accès mobile)")
	noBrowser := flag.Bool("no-browser", false, "ne pas ouvrir le navigateur au démarrage")
	showVersion := flag.Bool("version", false, "afficher la version")
	flag.Parse()

	if *showVersion {
		fmt.Println("Herboristitie", version)
		return
	}

	host := "0.0.0.0"
	if *localOnly {
		host = "127.0.0.1"
	}

	ln, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(*port)))
	if err != nil {
		// port occupé : on essaie les suivants
		for p := *port + 1; p < *port+20 && err != nil; p++ {
			ln, err = net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(p)))
		}
		if err != nil {
			fatal("Impossible d'ouvrir un port réseau : %v", err)
		}
	}
	actualPort := ln.Addr().(*net.TCPAddr).Port

	lanURLs := []string{}
	if !*localOnly {
		for _, ip := range lanIPs() {
			lanURLs = append(lanURLs, fmt.Sprintf("http://%s:%d/", ip, actualPort))
		}
	}

	sub, _ := fs.Sub(staticFiles, "static")
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.HandleFunc("/api/info", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(map[string]any{"version": version, "urls": lanURLs})
	})

	srv := &http.Server{
		Handler:           securityHeaders(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}

	localURL := fmt.Sprintf("http://localhost:%d/", actualPort)
	printBanner(localURL, lanURLs)

	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			fatal("Erreur du serveur : %v", err)
		}
	}()

	if !*noBrowser {
		go func() { time.Sleep(400 * time.Millisecond); openBrowser(localURL) }()
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	fmt.Println("\nArrêt d'Herboristitie. Aucune donnée n'a été conservée.")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}

// securityHeaders : pas de cache (aucune persistance), pas de ressources externes.
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "Méthode non autorisée", http.StatusMethodNotAllowed)
			return
		}
		if strings.HasSuffix(r.URL.Path, ".webmanifest") {
			h.Set("Content-Type", "application/manifest+json")
		}
		next.ServeHTTP(w, r)
	})
}

// lanIPs : adresses IPv4 privées de la machine (Wi-Fi / Ethernet), pour l'accès mobile.
func lanIPs() []string {
	var out []string
	ifaces, err := net.Interfaces()
	if err != nil {
		return out
	}
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		name := strings.ToLower(ifc.Name)
		if strings.Contains(name, "docker") || strings.HasPrefix(name, "veth") || strings.HasPrefix(name, "br-") ||
			strings.Contains(name, "vmnet") || strings.Contains(name, "virtualbox") || strings.Contains(name, "vethernet") {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			ipnet, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip := ipnet.IP.To4()
			if ip == nil || !ip.IsPrivate() {
				continue
			}
			out = append(out, ip.String())
		}
	}
	sort.Strings(out)
	return out
}

func printBanner(local string, lan []string) {
	fmt.Println()
	fmt.Println("  Herboristitie", version, "— plantes, champignons et posologies")
	fmt.Println("  ─────────────────────────────────────────────────────────")
	fmt.Println("  Sur cet ordinateur :  ", local)
	if len(lan) > 0 {
		fmt.Println("  Sur mobile (même Wi-Fi) :")
		for _, u := range lan {
			fmt.Println("                         ", u)
		}
	} else {
		fmt.Println("  Accès mobile : désactivé ou aucun réseau local détecté")
	}
	fmt.Println()
	fmt.Println("  Laissez cette fenêtre ouverte pendant l'utilisation.")
	fmt.Println("  Fermez-la (ou Ctrl+C) pour arrêter. Aucune donnée n'est enregistrée.")
	fmt.Println()
	if runtime.GOOS == "windows" && len(lan) > 0 {
		fmt.Println("  Si Windows demande l'autorisation du pare-feu, acceptez « Réseaux privés »")
		fmt.Println("  pour que les téléphones puissent se connecter.")
		fmt.Println()
	}
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		if os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
			return // serveur sans écran
		}
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func fatal(format string, a ...any) {
	log.Printf(format, a...)
	if runtime.GOOS == "windows" {
		fmt.Println("Appuyez sur Entrée pour fermer.")
		_, _ = fmt.Scanln()
	}
	os.Exit(1)
}
