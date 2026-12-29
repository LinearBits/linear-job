package jobs

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/png"
	"net/url"
	"strings"
	"testing"
)

func TestCompanyLogoOnlyAcceptsBoundedRasterImages(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 32, 32))); err != nil {
		t.Fatal(err)
	}
	valid := buf.Bytes()
	icon := make([]byte, 22)
	copy(icon, []byte{0, 0, 1, 0, 1, 0})
	binary.LittleEndian.PutUint32(icon[14:18], uint32(len(valid)))
	binary.LittleEndian.PutUint32(icon[18:22], 22)
	for _, tc := range []struct {
		name string
		data []byte
		want bool
	}{
		{name: "png", data: valid, want: true},
		{name: "png inside ico", data: append(icon, valid...), want: true},
		{name: "script", data: []byte("<svg onload='alert(1)'/>")},
		{name: "truncated icon", data: icon},
		{name: "too many bytes", data: make([]byte, companyLogoMaxBytes+1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := sanitizeCompanyLogo(tc.data)
			if (err == nil) != tc.want || (tc.want && !bytes.Equal(got, valid)) {
				t.Fatalf("sanitized result size %d, error %v", len(got), err)
			}
		})
	}
}

func TestCompanyLogoUsesOnlyEmployerHTTPSOrigins(t *testing.T) {
	origin := &url.URL{Scheme: "https", Host: "company.example", Path: "/"}
	for _, tc := range []struct {
		name, href string
		want       bool
	}{
		{name: "local", href: "/logo.png", want: true},
		{name: "www", href: "https://www.company.example/logo.png", want: true},
		{name: "unrelated origin", href: "https://other.example/logo.png"},
		{name: "downgrade", href: "http://company.example/logo.png"},
		{name: "svg", href: "/logo.svg"},
		{name: "credentials", href: "https://person@company.example/logo.png"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			link := companyLogoLink(origin, []byte(`<link rel="icon" href="`+tc.href+`">`))
			if (link != nil) != tc.want {
				t.Fatalf("logo link %v", link)
			}
		})
	}
	key := companyLogoPrefix + strings.Repeat("a", 64) + ".png"
	if !validCompanyLogoURL("https://cdn.example/"+key) || !validCompanyLogoURL("/uploads/"+key) ||
		validCompanyLogoURL("https://cdn.example/"+key+"?secret=1") || validCompanyLogoKey(companyLogoPrefix+"../../private") {
		t.Fatal("unexpected logo storage reference validation")
	}
}
