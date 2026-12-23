package jobs

import (
	"context"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func mcpListContacts(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.contactStore()
	if !ok {
		return nil, mcpUserError{"Contacts are unavailable."}
	}
	companyID := argString(args, "companyId")
	if companyID != "" {
		if _, err := database.ParseUUID(companyID); err != nil {
			return nil, mcpUserError{"Invalid companyId."}
		}
	}
	appID := argString(args, "applicationId")
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			return nil, mcpUserError{"Invalid applicationId."}
		}
	}
	limit := argInt(args, "limit", 20, 1, 50)
	offset := argInt(args, "offset", 0, 0, maxListOffset)
	var (
		list  []Contact
		total int
		err   error
	)
	if pager, paged := store.(contactPageStore); paged {
		list, err = pager.ListContactsPage(ctx, p.ID, companyID, appID, limit, offset)
		if err == nil {
			total, err = pager.CountContacts(ctx, p.ID, companyID, appID)
		}
	} else if list, err = store.ListContacts(ctx, p.ID, companyID, appID); err == nil {
		total = len(list)
		list = pageSlice(list, limit, offset)
	}
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []Contact{}
	}
	return map[string]any{"contacts": list, "total": total, "limit": limit, "offset": offset}, nil
}

func mcpGetContact(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.contactStore()
	if !ok {
		return nil, mcpUserError{"Contacts are unavailable."}
	}
	id := argString(args, "contactId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give a contactId from list_contacts."}
	}
	contact, err := store.GetContact(ctx, id, p.ID)
	if err != nil {
		return nil, err
	}
	if contact == nil {
		return nil, mcpUserError{"Contact not found."}
	}
	return map[string]any{"contact": contact}, nil
}

func mcpCreateContact(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.contactStore()
	if !ok {
		return nil, mcpUserError{"Contacts are unavailable."}
	}
	fullName := clampLen(argString(args, "fullName"), maxTitleLen)
	if fullName == "" {
		return nil, mcpUserError{"fullName is required."}
	}
	email := clampLen(argString(args, "email"), maxShortFieldLen)
	linkedin, valid := validateContactLinkedInURL(argString(args, "linkedinUrl"))
	if !valid {
		return nil, mcpUserError{"Invalid linkedinUrl: must be an http or https URL."}
	}
	if email != "" || linkedin != "" {
		dup, err := store.FindContactDuplicate(ctx, p.ID, email, linkedin)
		if err != nil {
			return nil, err
		}
		if dup != nil {
			return map[string]any{"contact": dup, "deduped": true}, nil
		}
	}
	var setFollowUp bool
	var followUpAt *time.Time
	if raw := argString(args, "nextFollowUpAt"); raw != "" {
		ts, err := parseMCPTimestamp(raw)
		if err != nil {
			return nil, err
		}
		setFollowUp, followUpAt = true, ts
	}
	leadStatus := argString(args, "leadStatus")
	if leadStatus != "" && !validLeadStatus(leadStatus) {
		return nil, mcpUserError{"Invalid leadStatus."}
	}
	companyID := argString(args, "companyId")
	if companyID != "" {
		if _, err := database.ParseUUID(companyID); err != nil {
			return nil, mcpUserError{"Invalid companyId."}
		}
	}
	presentTags, tags := optStringSlice(args, "tags")
	contact, err := store.CreateContact(ctx, ContactInput{
		ProfileID:         p.ID,
		CompanyID:         companyID,
		CompanyName:       clampLen(argString(args, "companyName"), maxTitleLen),
		FullName:          fullName,
		Role:              clampLen(argString(args, "role"), maxTitleLen),
		Email:             email,
		LinkedInURL:       linkedin,
		Relationship:      normalizeRelationship(argString(args, "relationship")),
		Source:            "manual",
		Notes:             clampLen(argString(args, "notes"), maxCoverLetterLen),
		LeadStatus:        normalizeLeadStatus(leadStatus),
		SetNextFollowUpAt: setFollowUp,
		NextFollowUpAt:    followUpAt,
		SetTags:           presentTags && len(tags) > 0,
		Tags:              normalizeLeadTags(tags),
	})
	if database.IsForeignKeyViolation(err) {
		return nil, mcpUserError{"Unknown companyId."}
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{"contact": contact, "deduped": false}, nil
}

func mcpUpdateContact(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.contactStore()
	if !ok {
		return nil, mcpUserError{"Contacts are unavailable."}
	}
	id := argString(args, "contactId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give a contactId from list_contacts."}
	}
	existing, err := store.GetContact(ctx, id, p.ID)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, mcpUserError{"Contact not found."}
	}
	in := ContactInput{
		ID:           existing.ID,
		ProfileID:    p.ID,
		CompanyID:    existing.CompanyID,
		CompanyName:  existing.CompanyName,
		FullName:     existing.FullName,
		Role:         existing.Role,
		Email:        existing.Email,
		LinkedInURL:  existing.LinkedInURL,
		Relationship: existing.Relationship,
		Notes:        existing.Notes,
	}
	if _, ok := args["companyId"]; ok {
		cid := argString(args, "companyId")
		if cid != "" {
			if _, err := database.ParseUUID(cid); err != nil {
				return nil, mcpUserError{"Invalid companyId."}
			}
		}
		in.CompanyID = cid
	}
	if _, ok := args["companyName"]; ok {
		in.CompanyName = clampLen(argString(args, "companyName"), maxTitleLen)
	}
	if _, ok := args["fullName"]; ok {
		name := clampLen(argString(args, "fullName"), maxTitleLen)
		if name == "" {
			return nil, mcpUserError{"fullName cannot be empty."}
		}
		in.FullName = name
	}
	if _, ok := args["role"]; ok {
		in.Role = clampLen(argString(args, "role"), maxTitleLen)
	}
	if _, ok := args["email"]; ok {
		in.Email = clampLen(argString(args, "email"), maxShortFieldLen)
	}
	if _, ok := args["linkedinUrl"]; ok {
		linkedin, valid := validateContactLinkedInURL(argString(args, "linkedinUrl"))
		if !valid {
			return nil, mcpUserError{"Invalid linkedinUrl: must be an http or https URL."}
		}
		in.LinkedInURL = linkedin
	}
	if _, ok := args["relationship"]; ok {
		in.Relationship = normalizeRelationship(argString(args, "relationship"))
	}
	if _, ok := args["notes"]; ok {
		in.Notes = clampLen(argString(args, "notes"), maxCoverLetterLen)
	}
	if _, ok := args["leadStatus"]; ok {
		ls := argString(args, "leadStatus")
		if !validLeadStatus(ls) {
			return nil, mcpUserError{"Invalid leadStatus."}
		}
		in.LeadStatus = normalizeLeadStatus(ls)
	}
	if _, ok := args["nextFollowUpAt"]; ok {
		ts, err := parseMCPTimestamp(argString(args, "nextFollowUpAt"))
		if err != nil {
			return nil, err
		}
		in.SetNextFollowUpAt, in.NextFollowUpAt = true, ts
	}
	if present, tags := optStringSlice(args, "tags"); present {
		in.SetTags = true
		in.Tags = normalizeLeadTags(tags)
	}
	updated, err := store.UpdateContact(ctx, in)
	if database.IsForeignKeyViolation(err) {
		return nil, mcpUserError{"Unknown companyId."}
	}
	if err != nil {
		return nil, err
	}
	if updated == nil {
		return nil, mcpUserError{"Contact not found."}
	}
	return map[string]any{"contact": updated}, nil
}

func mcpLogContactTouch(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.contactStore()
	if !ok {
		return nil, mcpUserError{"Contacts are unavailable."}
	}
	contactID := argString(args, "contactId")
	if _, err := database.ParseUUID(contactID); err != nil {
		return nil, mcpUserError{"Give a contactId from list_contacts."}
	}
	appID := argString(args, "applicationId")
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			return nil, mcpUserError{"Invalid applicationId."}
		}
	}
	channel := strings.ToLower(argString(args, "channel"))
	if !touchChannels[channel] {
		channel = "email"
	}
	direction := strings.ToLower(argString(args, "direction"))
	if direction != "inbound" {
		direction = "outbound"
	}
	var followUpAt *time.Time
	if raw := argString(args, "followUpAt"); raw != "" {
		ts, err := parseMCPTimestamp(raw)
		if err != nil {
			return nil, err
		}
		followUpAt = ts
	}
	touch, err := store.CreateContactTouch(ctx, ContactTouchInput{
		ProfileID:     p.ID,
		ContactID:     contactID,
		ApplicationID: appID,
		Channel:       channel,
		Direction:     direction,
		Summary:       clampLen(argString(args, "summary"), maxCoverLetterLen),
		FollowUpAt:    followUpAt,
	})
	if err != nil {
		return nil, err
	}
	if touch == nil {
		return nil, mcpUserError{"Contact or application not found."}
	}
	return map[string]any{"touch": touch}, nil
}

