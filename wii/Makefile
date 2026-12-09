#---------------------------------------------------------------------------------
# WiiWubble for Wii (devkitPPC + libogc). Build: make   ->  wiiwubble.dol
#---------------------------------------------------------------------------------
.SUFFIXES:
ifeq ($(strip $(DEVKITPPC)),)
$(error "Please set DEVKITPPC in your environment. export DEVKITPPC=<path to>devkitPPC")
endif
include $(DEVKITPPC)/wii_rules

TARGET		:=	wiiwubble
BUILD		:=	build
SOURCES		:=	source
DATA		:=	data
INCLUDES	:=

CFLAGS	= -O2 -Wall -Wno-unused-function -Wno-misleading-indentation $(MACHDEP) $(INCLUDE)
CXXFLAGS	=	$(CFLAGS)
LDFLAGS	=	$(MACHDEP) -Wl,-Map,$(notdir $@).map
LIBS	:=	-lwiiuse -lbte -lfat -lasnd -logc -lm
LIBDIRS	:=

ifneq ($(BUILD),$(notdir $(CURDIR)))
export OUTPUT	:=	$(CURDIR)/$(TARGET)
export VPATH	:=	$(foreach dir,$(SOURCES),$(CURDIR)/$(dir)) $(foreach dir,$(DATA),$(CURDIR)/$(dir))
export DEPSDIR	:=	$(CURDIR)/$(BUILD)
CFILES		:=	$(foreach dir,$(SOURCES),$(notdir $(wildcard $(dir)/*.c)))
export LD	:=	$(CC)
export OFILES_SOURCES := $(CFILES:.c=.o)
export OFILES := $(OFILES_SOURCES)
export INCLUDE	:=	$(foreach dir,$(INCLUDES), -iquote $(CURDIR)/$(dir)) $(foreach dir,$(LIBDIRS),-I$(dir)/include) -I$(CURDIR)/$(BUILD) -I$(LIBOGC_INC)
export LIBPATHS	:= -L$(LIBOGC_LIB) $(foreach dir,$(LIBDIRS),-L$(dir)/lib)
.PHONY: $(BUILD) clean package
$(BUILD):
	@[ -d $@ ] || mkdir -p $@
	@$(MAKE) --no-print-directory -C $(BUILD) -f $(CURDIR)/Makefile
clean:
	@rm -fr $(BUILD) $(OUTPUT).elf $(OUTPUT).dol
package: $(BUILD)
	@mkdir -p ../dist/wii/apps/wiiwubble
	@cp $(OUTPUT).dol ../dist/wii/apps/wiiwubble/boot.dol
	@cp meta.xml icon.png config.txt ../dist/wii/apps/wiiwubble/
	@cp ../assets/audio/bank.bin ../dist/wii/apps/wiiwubble/
else
DEPENDS	:=	$(OFILES:.o=.d)
$(OUTPUT).dol: $(OUTPUT).elf
$(OUTPUT).elf: $(OFILES)
-include $(DEPENDS)
endif
