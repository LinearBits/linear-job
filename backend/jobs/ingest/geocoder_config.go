package ingest

import (
	"errors"
	"net/url"
	"os"
	"strings"
)

// OpenMeteoSearchURL is Open-Meteo's free geocoding endpoint. Its free tier
// is for non-commercial use, about 10,000 calls a day, with no key; a
// commercial deployment should take an Open-Meteo API plan (customer
// endpoint plus key) or point the geocoder at a compatible service.
const OpenMeteoSearchURL = "https://geocoding-api.open-meteo.com/v1/search"

// GeocoderConfig is the forward geocoder ingest and location autocomplete
// share. It speaks Open-Meteo's search API.
//
//	JOBS_GEOCODER_URL      search endpoint (default OpenMeteoSearchURL), e.g.
//	                       https://customer-geocoding-api.open-meteo.com/v1/search
//	JOBS_GEOCODER_API_KEY  sent as the apikey parameter
//	JOBS_GEOCODER=off      no geocoding: jobs keep no coordinates, radius
//	                       search finds none and autocomplete answers 503
type GeocoderConfig struct {
	SearchURL string
	APIKey    string
	Disabled  bool
}

// Geocoder reads the geocoder configuration from the environment.
func Geocoder() GeocoderConfig {
	cfg := GeocoderConfig{
		SearchURL: strings.TrimSpace(os.Getenv("JOBS_GEOCODER_URL")),
		APIKey:    strings.TrimSpace(os.Getenv("JOBS_GEOCODER_API_KEY")),
	}
	switch strings.ToLower(strings.TrimSpace(os.Getenv("JOBS_GEOCODER"))) {
	case "off", "false", "0", "disabled", "none":
		cfg.Disabled = true
	}
	if u, err := url.Parse(cfg.SearchURL); cfg.SearchURL == "" || err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		cfg.SearchURL = OpenMeteoSearchURL
	}
	return cfg
}

// RequestURL is the search URL for params, with the API key when set.
func (c GeocoderConfig) RequestURL(params url.Values) string {
	u, err := url.Parse(c.SearchURL)
	if err != nil {
		u, _ = url.Parse(OpenMeteoSearchURL)
	}
	query := u.Query()
	for key, values := range params {
		query[key] = values
	}
	if c.APIKey != "" {
		query.Set("apikey", c.APIKey)
	}
	u.RawQuery = query.Encode()
	return u.String()
}

// RedactURLError strips the query and any user info from the URL inside a
// request error (*url.Error, which prints its URL), so the API key never
// reaches a log. Other errors pass through; errors.Is still sees the cause.
func RedactURLError(err error) error {
	var ue *url.Error
	if !errors.As(err, &ue) {
		return err
	}
	redacted := ""
	if u, perr := url.Parse(ue.URL); perr == nil {
		u.RawQuery, u.ForceQuery, u.User, u.Fragment = "", false, nil, ""
		redacted = u.String()
	}
	return &url.Error{Op: ue.Op, URL: redacted, Err: ue.Err}
}
